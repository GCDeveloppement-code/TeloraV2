import type { WazoService } from '../wazo/wazo.service';
import { newClientPresets, normCid, presetPatterns, type Pattern } from './raccordement.rules';

// Chemin d'un appel vers l'extérieur dans Wazo (et donc d'un renvoi vers un
// numéro externe, qui est composé dans le contexte interne de la personne) :
//   contexte interne du client  --inclut-->  contexte « sortant » (type outcall)
//   contexte sortant  --porte-->  les motifs de numérotation d'une sortie (outcall)
//   sortie  --utilise, dans l'ordre-->  un ou plusieurs trunks SIP
// Sans contexte sortant inclus, Asterisk ne trouve aucun motif : l'appel échoue
// avant même de chercher un trunk.

const items = async (w: WazoService, path: string, t: string) => ((await w.get<{ items: any[] }>(path, t))?.items ?? []);
export const OUT_LABEL = 'Sortant';

export async function contextsOf(w: WazoService, t: string) { return items(w, '/confd/1.1/contexts?recurse=false', t); }

// Crée le contexte sortant s'il manque et l'inclut dans le contexte interne.
// Rejouable : ne fait rien si tout est déjà en place.
export async function ensureOutContext(w: WazoService, t: string, internalName: string): Promise<{ out: any; created: boolean; linked: boolean }> {
  const ctxs = await contextsOf(w, t);
  const internal = ctxs.find((c) => c.name === internalName);
  if (!internal) throw new Error(`Contexte interne ${internalName} introuvable dans Wazo`);
  let out = ctxs.find((c) => c.type === 'outcall');
  let created = false, linked = false;
  if (!out) { out = await w.post<any>('/confd/1.1/contexts', { label: OUT_LABEL, type: 'outcall' }, t); created = true; }
  // La liste des contextes inclus est remplacée en bloc : on relit l'actuelle.
  const cur = await w.get<any>(`/confd/1.1/contexts/${internal.id}`, t);
  const inc: any[] = cur?.contexts ?? [];
  if (!inc.some((c) => c.id === out.id)) {
    await w.put(`/confd/1.1/contexts/${internal.id}/contexts`, { contexts: [...inc.map((c) => ({ id: c.id })), { id: out.id }] }, t);
    linked = true;
  }
  return { out, created, linked };
}

// Motifs d'une sortie, quel que soit le format renvoyé (wazo-confd aplatit
// l'extension dans le motif : id, exten, context, caller_id, strip_digits...).
export function patternsOf(o: any): (Pattern & { id: number; cid: string })[] {
  return (o?.extensions ?? []).map((e: any) => ({
    id: Number(e.id ?? e.extension?.id), exten: String(e.exten ?? e.extension?.exten ?? ''), strip: Number(e.strip_digits ?? 0),
    ext: String(e.external_prefix ?? ''), cid: String(e.caller_id ?? ''),
  })).filter((p: any) => p.exten);
}

// Ajoute un motif à une sortie (extension dans le contexte sortant + association).
export async function addPattern(w: WazoService, t: string, outcallId: number, outCtx: string, p: Pattern, cid: string | null) {
  let ext: any;
  try { ext = await w.post<any>('/confd/1.1/extensions', { exten: p.exten, context: outCtx }, t); }
  catch (e) {
    // Une extension orpheline (ancienne sortie supprimée à la main) : on la reprend.
    ext = (await items(w, `/confd/1.1/extensions?context=${encodeURIComponent(outCtx)}&recurse=false`, t)).find((x) => x.exten === p.exten && x.context === outCtx && !x.outcall);
    if (!ext) throw e;
  }
  await w.put(`/confd/1.1/outcalls/${outcallId}/extensions/${ext.id}`, { caller_id: cid || null, external_prefix: p.ext || null, strip_digits: p.strip || 0 }, t);
}
export async function removePattern(w: WazoService, t: string, outcallId: number, extId: number) {
  await w.del(`/confd/1.1/outcalls/${outcallId}/extensions/${extId}`, t).catch(() => undefined);
  await w.del(`/confd/1.1/extensions/${extId}`, t);
}

// À la création d'un client : contexte sortant inclus, puis une sortie principale
// sans trunk (destinations choisies dans Admin + urgences, numéro principal présenté). Il ne reste
// qu'à déclarer le trunk de l'opérateur dans l'écran Trunk.
export async function prepareOutgoing(w: WazoService, t: string, internalName: string, mainNumber: string | null) {
  const { out } = await ensureOutContext(w, t, internalName);
  if ((await items(w, '/confd/1.1/outcalls', t)).length) return;
  const o = await w.post<any>('/confd/1.1/outcalls', { name: 'Sortie principale', description: 'Créée par Telora', internal_caller_id: false, enabled: true }, t);
  const cid = normCid(mainNumber);
  for (const k of ['urg', ...newClientPresets()]) for (const p of presetPatterns(k)) await addPattern(w, t, o.id, out.name, p, cid && cid !== 'invalide' ? cid : null);
}
