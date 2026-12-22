import { BadRequestException } from '@nestjs/common';
import { knownCode } from '../settings/store';
import { phoneInfo, type PhoneInfo } from '../devices/models.catalog';

// Les modèles de postes ont une seule source : devices/models.catalog.ts.
export { phoneInfo, type PhoneInfo };

// Catalogue des touches programmables (« func keys » de wazo-confd 1.1).
// Tout ce qui part vers Wazo est reconstruit ici, champ par champ, à partir de
// listes fermées : aucun type, aucune action ni aucune destination non prévue
// ne peut passer, même si le navigateur envoie autre chose. La téléphonie est
// une cible de fraude : une touche vers un numéro arbitraire ou un objet d'un
// autre client doit être impossible.
// Source : wazo_confd/plugins/func_key/schema.py et validator.py.

export const FK_TYPES = ['user', 'custom', 'group', 'queue', 'conference', 'paging', 'forward', 'service', 'transfer', 'parking', 'park_position', 'onlinerec', 'groupmember', 'agent', 'bsfilter'] as const;
export type FkType = (typeof FK_TYPES)[number];
export const FK_SERVICES = ['enablednd', 'vmusermsg', 'enablevm', 'vmuserpurge', 'fwdundoall', 'incallfilter', 'callrecord', 'pickup', 'directoryaccess', 'phonestatus', 'recsnd'] as const;
export const FK_FORWARDS = ['unconditional', 'busy', 'noanswer'] as const;
export const FK_TRANSFERS = ['blind', 'attended'] as const;
export const FK_MEMBER_ACTIONS = ['join', 'leave', 'toggle'] as const;
export const FK_AGENT_ACTIONS = ['login', 'logout', 'toggle'] as const;
// Valeurs acceptées pour le champ « action » du formulaire (vérifiées ensuite type par type).
export const FK_ACTIONS = [...new Set<string>([...FK_SERVICES, ...FK_FORWARDS, ...FK_TRANSFERS, ...FK_MEMBER_ACTIONS, ...FK_AGENT_ACTIONS])];

// Wazo coupe la supervision (blf) pour les autres types : on fait pareil pour que l'écran dise vrai.
const BLF_TYPES = new Set<string>(['agent', 'bsfilter', 'conference', 'custom', 'forward', 'groupmember', 'park_position', 'user']);
const BLF_SERVICES = new Set<string>(['callrecord', 'enablednd', 'enablevm', 'incallfilter']);
export const supportsBlf = (d: { type?: unknown; service?: unknown }) => (d.type === 'service' ? BLF_SERVICES.has(String(d.service)) : BLF_TYPES.has(String(d.type)));

export const MAX_POS = 120;
export const LABEL_MAX = 40;
// Numéro composé : chiffres, étoile, « + » en tête. Plus strict que Wazo (qui accepte aussi des lettres).
export const EXTEN = /^\+?[0-9*]{1,20}$/;
// Wazo refuse \n \r \t et « ; » dans un libellé ; on écarte aussi tous les caractères de contrôle.
export const LABEL = /^[^\x00-\x1f\x7f;]*$/;

export const TYPE_FR: Record<FkType, string> = {
  user: 'Supervision d’un collègue', custom: 'Numéro rapide', group: 'Appeler un groupe', queue: 'Appeler une file', conference: 'Conférence', paging: 'Interphone',
  forward: 'Renvoi', service: 'Service', transfer: 'Transfert', parking: 'Parking', park_position: 'Place de parking', onlinerec: 'Enregistrer l’appel',
  groupmember: 'Entrer ou sortir d’un groupe', agent: 'Agent de file d’attente', bsfilter: 'Filtrage d’appels',
};
export const SERVICE_FR: Record<string, string> = {
  enablednd: 'Ne pas déranger', vmusermsg: 'Consulter la messagerie', enablevm: 'Activer ou couper la messagerie', vmuserpurge: 'Vider la messagerie',
  fwdundoall: 'Annuler tous les renvois', incallfilter: 'Filtrage des appels entrants', callrecord: 'Enregistrer l’appel', pickup: 'Intercepter un appel',
  directoryaccess: 'Annuaire', phonestatus: 'État du poste', recsnd: 'Enregistrer un son',
};
export const FORWARD_FR: Record<string, string> = { unconditional: 'Renvoi immédiat', busy: 'Renvoi si occupé', noanswer: 'Renvoi sans réponse' };
export const TRANSFER_FR: Record<string, string> = { blind: 'Transfert direct', attended: 'Transfert supervisé' };
export const MEMBER_FR: Record<string, string> = { join: 'Entrer dans', leave: 'Sortir de', toggle: 'Entrer ou sortir de' };
export const AGENT_FR: Record<string, string> = { login: 'Connexion', logout: 'Déconnexion', toggle: 'Connexion ou déconnexion' };

// Objets du client que l'on peut viser. Tous lus dans Wazo avec l'en-tête du client.
export type FkRefs = {
  me: number;
  users: { id: number; who: string; ext?: string }[];
  groups: { id: number; name: string; num?: string }[];
  queues: { id: number; name: string; num?: string }[];
  conferences: { id: number; name: string; num?: string }[];
  pagings: { id: number; name: string; num?: string }[];
  parkings: { id: number; name: string; num?: string; start: number | null; end: number | null }[];
  agents: { id: number; who: string; num?: string }[];
  filters: { memberId: number; name: string; who: string }[];
};
export type FkInput = { type: string; target?: number; action?: string; exten?: string; position?: number };

const bad = (m: string) => new BadRequestException(m);
const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 2 ** 31;
const oneOf = <T extends readonly string[]>(v: unknown, list: T, what: string): T[number] => {
  if (typeof v !== 'string' || !(list as readonly string[]).includes(v)) throw bad(`${what} : valeur non prévue`);
  return v as T[number];
};
const exten = (v: unknown, required: boolean) => {
  if (v === undefined || v === null || v === '') { if (required) throw bad('Indique le numéro à composer'); return undefined; }
  const s = String(v).replace(/[\s.\-()]/g, '');
  if (!EXTEN.test(s)) throw bad('Numéro invalide : chiffres, étoile et « + » en tête seulement, 20 caractères au plus');
  return s;
};
function pick<T extends { id: number }>(list: T[], id: unknown, what: string): T {
  const f = isInt(id) ? list.find((o) => o.id === id) : undefined;
  if (!f) throw bad(`${what} introuvable chez ce client`);
  return f;
}

// Construit la destination envoyée à Wazo à partir du formulaire, en ne gardant que les champs du type.
export function buildDestination(i: FkInput, r: FkRefs): Record<string, unknown> {
  const type = oneOf(i.type, FK_TYPES, 'Type de touche');
  switch (type) {
    case 'user': {
      const u = pick(r.users, i.target, 'Collègue');
      if (u.id === r.me) throw bad('Pas de touche vers le poste lui-même : choisis un collègue');
      return { type, user_id: u.id };
    }
    case 'custom': return { type, exten: exten(i.exten, true) };
    case 'group': return { type, group_id: pick(r.groups, i.target, 'Groupe').id };
    case 'groupmember': return { type, group_id: pick(r.groups, i.target, 'Groupe').id, action: oneOf(i.action, FK_MEMBER_ACTIONS, 'Action sur le groupe') };
    case 'queue': return { type, queue_id: pick(r.queues, i.target, 'File d’attente').id };
    case 'conference': return { type, conference_id: pick(r.conferences, i.target, 'Conférence').id };
    case 'paging': return { type, paging_id: pick(r.pagings, i.target, 'Interphone').id };
    case 'agent': return { type, agent_id: pick(r.agents, i.target, 'Agent').id, action: oneOf(i.action, FK_AGENT_ACTIONS, 'Action de l’agent') };
    case 'service': return { type, service: oneOf(i.action, FK_SERVICES, 'Service') };
    case 'transfer': return { type, transfer: oneOf(i.action, FK_TRANSFERS, 'Type de transfert') };
    case 'onlinerec': return { type };
    case 'forward': {
      const d: Record<string, unknown> = { type, forward: oneOf(i.action, FK_FORWARDS, 'Type de renvoi') };
      const e = exten(i.exten, false); if (e) d.exten = e;
      return d;
    }
    case 'parking': {
      const p = pick(r.parkings, i.target, 'Parking');
      if (!p.num) throw bad('Ce parking n’a pas de numéro dans Wazo : impossible d’y garer un appel');
      return { type, parking_lot_id: p.id };
    }
    case 'park_position': {
      const p = pick(r.parkings, i.target, 'Parking');
      const n = i.position;
      if (!isInt(n) || p.start === null || p.end === null || n < p.start || n > p.end) throw bad(`Place hors du parking${p.start !== null ? ` (de ${p.start} à ${p.end})` : ''}`);
      return { type, parking_lot_id: p.id, position: n };
    }
    case 'bsfilter': {
      const f = isInt(i.target) ? r.filters.find((m) => m.memberId === i.target) : undefined;
      if (!f) throw bad('Ce filtrage d’appels ne concerne pas cette personne');
      return { type, filter_member_id: f.memberId };
    }
  }
}

// Relit une destination renvoyée par Wazo et n'en garde que les champs d'entrée
// (sans href, noms, etc.). Null si le type n'est pas connu de Telora.
export function cleanDestination(d: any): Record<string, unknown> | null {
  const type = d?.type;
  if (!(FK_TYPES as readonly string[]).includes(type)) return null;
  const n = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
  const out: Record<string, unknown> = { type };
  const keep: Record<FkType, string[]> = {
    user: ['user_id'], custom: ['exten'], group: ['group_id'], groupmember: ['group_id', 'action'], queue: ['queue_id'], conference: ['conference_id'], paging: ['paging_id'],
    agent: ['agent_id', 'action'], service: ['service'], transfer: ['transfer'], onlinerec: [], forward: ['forward', 'exten'], parking: ['parking_lot_id'],
    park_position: ['parking_lot_id', 'position'], bsfilter: ['filter_member_id'],
  };
  for (const f of keep[type as FkType]) {
    const v = d[f];
    if (v === undefined || v === null || v === '') continue;
    out[f] = /_id$|^position$/.test(f) ? n(v) : String(v);
  }
  return out;
}

// Empreinte d'une destination : Wazo refuse deux touches identiques sur un même poste.
export const destKey = (d: Record<string, unknown> | null) => (d ? JSON.stringify(Object.keys(d).sort().map((k) => [k, d[k]])) : '');

export function cleanLabel(s: unknown): string | null {
  if (s === undefined || s === null) return null;
  const t = String(s).trim();
  if (!t) return null;
  if (t.length > LABEL_MAX || !LABEL.test(t)) throw bad(`Libellé invalide : ${LABEL_MAX} caractères au plus, sans point-virgule`);
  return t;
}

// Texte lisible d'une touche, pour l'écran et pour le journal.
export function describe(d: any, r: Partial<FkRefs>): { title: string; sub: string } {
  const type = d?.type as FkType;
  const by = <T extends { id: number }>(l: T[] | undefined, id: unknown) => l?.find((o) => o.id === Number(id));
  const nm = (o: any, fb: string) => (o ? o.name ?? o.who : fb);
  switch (type) {
    case 'user': { const u = by(r.users, d.user_id); const fb = `${d.user_firstname ?? d.user?.firstname ?? ''} ${d.user_lastname ?? d.user?.lastname ?? ''}`.trim(); return { title: u?.who ?? (fb || `Utilisateur ${d.user_id}`), sub: u?.ext ? `Poste ${u.ext}` : TYPE_FR.user }; }
    case 'custom': return { title: String(d.exten ?? ''), sub: TYPE_FR.custom };
    case 'group': return { title: nm(by(r.groups, d.group_id), d.group_label || d.group_name || `Groupe ${d.group_id}`), sub: TYPE_FR.group };
    case 'groupmember': return { title: nm(by(r.groups, d.group_id), d.group_label || d.group_name || `Groupe ${d.group_id}`), sub: `${MEMBER_FR[d.action] ?? 'Entrer ou sortir de'} ce groupe` };
    case 'queue': return { title: nm(by(r.queues, d.queue_id), `File ${d.queue_id}`), sub: TYPE_FR.queue };
    case 'conference': return { title: nm(by(r.conferences, d.conference_id), `Salle ${d.conference_id}`), sub: TYPE_FR.conference };
    case 'paging': return { title: nm(by(r.pagings, d.paging_id), `Interphone ${d.paging_id}`), sub: TYPE_FR.paging };
    case 'agent': { const a = by(r.agents, d.agent_id); return { title: a?.who ?? `Agent ${d.agent_id}`, sub: `${AGENT_FR[d.action] ?? 'Agent'} aux files` }; }
    case 'service': return { title: SERVICE_FR[d.service] ?? String(d.service), sub: TYPE_FR.service };
    case 'transfer': return { title: TRANSFER_FR[d.transfer] ?? 'Transfert', sub: TYPE_FR.transfer };
    case 'onlinerec': return { title: TYPE_FR.onlinerec, sub: 'Pendant la conversation' };
    case 'forward': return { title: FORWARD_FR[d.forward] ?? 'Renvoi', sub: d.exten ? `Vers ${d.exten}` : 'Vers le numéro déjà réglé' };
    case 'parking': return { title: nm(by(r.parkings, d.parking_lot_id), d.parking_lot_name || 'Parking'), sub: 'Garer l’appel en cours' };
    case 'park_position': return { title: `Place ${d.position}`, sub: nm(by(r.parkings, d.parking_lot_id), d.parking_lot_name || 'Parking') };
    case 'bsfilter': { const f = r.filters?.find((m) => m.memberId === Number(d.filter_member_id)); const fb = `${d.filter_member_firstname ?? ''} ${d.filter_member_lastname ?? ''}`.trim(); return { title: f ? f.name : TYPE_FR.bsfilter, sub: f ? `Secrétaire : ${f.who}` : fb || TYPE_FR.bsfilter }; }
  }
  return { title: String(d?.type ?? 'Touche'), sub: 'Type inconnu de Telora' };
}

// ===== Types de touches natifs (Yealink : linekey.N.type) =====
// Un type natif est géré par le poste lui-même (renvoi, ne pas déranger, transfert...)
// au lieu d'un code de fonction Wazo (*21...) composé en coulisse. Valeurs du guide
// d'auto-provisioning Yealink T4x/T5x ; Grandstream et Fanvil gardent les codes Wazo.
export const YL_KEY = { forward: 2, transfer: 3, dnd: 5, voicemail: 12, speedDial: 13, park: 10, groupPickup: 23 } as const;
export type NativeKey = { type: number; value: string };
export function nativeKey(p: PhoneInfo, d: Record<string, unknown> | null, blf: boolean, refs: Partial<FkRefs>): NativeKey | null {
  if (!d || !p.native || p.vendor !== 'yealink') return null;
  switch (d.type) {
    case 'forward': return d.forward === 'unconditional' ? { type: YL_KEY.forward, value: String(d.exten ?? '') } : null; // occupé et sans réponse : pas de touche native
    case 'transfer': return { type: YL_KEY.transfer, value: '' };
    case 'service':
      if (d.service === 'enablednd') return { type: YL_KEY.dnd, value: '' };
      if (d.service === 'vmusermsg') return { type: YL_KEY.voicemail, value: knownCode('vmusermsg', '*98') };
      if (d.service === 'pickup') return { type: YL_KEY.groupPickup, value: knownCode('pickupexten', '*8') };
      return null;
    case 'parking': { const n = refs.parkings?.find((o) => o.id === Number(d.parking_lot_id))?.num; return n ? { type: YL_KEY.park, value: n } : null; }
    case 'custom': return blf ? null : { type: YL_KEY.speedDial, value: String(d.exten ?? '') };
    default: return null;
  }
}
// Lignes de conf Yealink qui remplacent, à la fin du fichier, celles que le greffon Wazo a écrites.
export function nativeLines(p: PhoneInfo, keys: { pos: number; label: string | null; dest: Record<string, unknown> | null; blf: boolean }[], refs: Partial<FkRefs>): string {
  const max = Math.max(1, (p.left + p.right) * p.pages) || 27;
  const out: string[] = [];
  for (const k of keys.sort((a, b) => a.pos - b.pos)) {
    if (k.pos > max) continue;
    const n = nativeKey(p, k.dest, k.blf, refs);
    if (!n) continue;
    const clean = (s: string) => s.replace(/[\r\n]/g, ' ');
    out.push(`linekey.${k.pos}.type = ${n.type}`, `linekey.${k.pos}.line = 1`, `linekey.${k.pos}.value = ${clean(n.value)}`, `linekey.${k.pos}.label = ${clean(k.label ?? '')}`);
  }
  return out.join('\n');
}
