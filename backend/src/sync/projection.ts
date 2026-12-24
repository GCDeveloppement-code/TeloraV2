import { FERIES_FIXES, GRP_STRAT, JOURS, Q_STRAT, expandNums, type Converted, type Src, type SynBloc, type SynPlan, type SynSite, type V } from './synapse-plan';
import type { Vue } from './vue';

// Report dans le plan d'appels de Synapse de ce qui a été publié dans Telora.
// Le plan garde ses blocs, ses noms et sa mise en page : seuls les réglages changés
// sont écrits. Ce que Synapse ne sait pas représenter est rendu dans `manual`.
export interface Projected { sites: SynSite[]; manual: string[]; ids: Record<string, string> }

const inv = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const GRP = inv(GRP_STRAT), QUEUE = inv(Q_STRAT);
const s = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const DIGITS = (x: string) => x.replace(/\D/g, '');
const fr = (x: string) => (x.length === 10 ? x.replace(/(\d{2})(?=\d)/g, '$1 ') : x);
const hm = (x: number) => (x >= 24 ? '23:59' : `${String(Math.floor(x)).padStart(2, '0')}:${String(Math.round((x % 1) * 60)).padStart(2, '0')}`);
const put = (o: V, k: string, v: unknown) => { if (v === '' || v === null || v === undefined || (Array.isArray(v) && !v.length)) delete o[k]; else o[k] = v; };
export const siteKey = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || 'site';
// Identifiant Synapse (40 caractères au plus) d'un élément né dans Telora : toujours le même.
const newId = (id: string) => `tl-${id.replace(/[^A-Za-z0-9_-]/g, '')}`.slice(0, 40);

// Jours fermés vers le texte de Synapse, les jours qui se suivent sur une ligne.
export function closedText(days: string[]): string {
  const t = (d: string) => Date.UTC(2000, Number(d.slice(3)) - 1, Number(d.slice(0, 2))) / 864e5;
  const l = [...new Set(days)].sort((a, b) => t(a) - t(b)), out: string[][] = [];
  for (const d of l) { const g = out[out.length - 1]; if (g && t(d) - t(g[1]) === 1) g[1] = d; else out.push([d, d]); }
  if (out.length > 1 && out[0][0] === '01/01' && out[out.length - 1][1] === '31/12') { const f = out.shift()!; out[out.length - 1][1] = f[1]; }
  return out.map(([a, b]) => (a === b ? a : `${a} au ${b}`)).join('\n');
}

export function project(input: SynSite[], conv: Converted, changes: string[], now: Vue, userSite: Record<string, string> = {}): Projected {
  const sites: SynSite[] = JSON.parse(JSON.stringify(input));
  const src: Record<string, Src> = { ...conv.src }, manual = new Set<string>(), ids: Record<string, string> = {};
  let planSrc = conv.planSrc;
  const multi = sites.length > 1;
  const P = (i: number): SynPlan => sites[i].plan;
  const poste = (k: string) => { const x = src[k]; return x?.kind === 'poste' ? P(x.site).ressources.postes.find((p) => p.id === x.id) : undefined; };
  const bloc = (x: Src | null | undefined) => (x?.kind === 'bloc' ? P(x.site).blocs.find((b) => b.id === x.id) : undefined);
  const E = changes.map((p) => { const [k, id, f] = p.split('|'); return { p, k, id, f, x: now[p] as any }; });
  const no = (p: string) => { manual.add(p); };
  const untag = (name: string, i: number) => (multi && name.endsWith(` (${sites[i].nom})`) ? name.slice(0, -sites[i].nom.length - 3) : name);
  const uniq = (i: number, id: string) => { const l = [...P(i).blocs, ...P(i).ressources.postes, ...P(i).ressources.calendriers, ...P(i).ressources.annonces]; let n = id, c = 2; while (l.some((x) => x.id === n)) n = `${id.slice(0, 36)}-${c++}`; return n; };
  const addBloc = (i: number, type: string, data: V, id: string, near?: SynBloc & { x?: number; y?: number }): SynBloc => {
    const b: any = { id: uniq(i, id), type, data };
    if (near && typeof near.x === 'number') { b.x = near.x + 280; b.y = (near.y ?? 0) + 120 * P(i).liens.filter((l) => l.source === near.id).length; }
    P(i).blocs.push(b);
    return b;
  };

  // Un élément nouveau va sur le site de ce qui y mène ; à défaut sur le premier.
  const siteOf = (id: string): number => {
    const u = userSite[id]; if (u) { const i = sites.findIndex((x) => x.id === u); if (i >= 0) return i; }
    for (const [p, v] of Object.entries(now)) { const e = p.split('|'); const own = src[e[1]]?.site; if (own !== undefined && (v as any)?.id === id) return own; }
    const m = now[`g|${id}|members`] ?? now[`q|${id}|members`];
    return Array.isArray(m) ? src[m[0]]?.site ?? 0 : 0;
  };
  const TYPE: Record<string, [string, string]> = { g: ['groupe', 'g'], q: ['file', 'q'], i: ['svi', 'i'], v: ['messagerie', 'v'] };
  const born = E.filter((e) => e.f === '@' && e.x && ['u', 'h', 'g', 'q', 'i', 'v'].includes(e.k)).sort((a, b) => 'uhgqiv'.indexOf(a.k) - 'uhgqiv'.indexOf(b.k));
  for (const { k, id } of born) {
    if (src[id]) continue;
    const i = siteOf(id), sid = siteKey(sites[i].id);
    if (k === 'u') { const x = uniq(i, newId(id)); P(i).ressources.postes.push({ id: x }); src[id] = { site: i, kind: 'poste', id: x }; ids[`new-u-${sid}-${x}`] = id; }
    else if (k === 'h') { const x = uniq(i, newId(id)); P(i).ressources.calendriers.push({ id: x }); src[id] = { site: i, kind: 'cal', id: x }; ids[`new-h-${sid}-${x}`] = id; }
    else { const b = addBloc(i, TYPE[k][0], k === 'v' ? { boite: 'Générale' } : {}, newId(id)); src[id] = { site: i, kind: 'bloc', id: b.id }; ids[`new-${TYPE[k][1]}-${sid}-${b.id}`] = id; }
  }

  // Bloc du site `i` qui mène à une destination, créé s'il n'existe pas. null : impossible à représenter.
  const target = (i: number, d: any, near?: SynBloc): string | null => {
    const B = P(i).blocs;
    if (d.t === 'user' || (d.t === 'vm' && d.u)) {
      const x = src[d.t === 'user' ? d.id : d.u]; if (x?.kind !== 'poste' || x.site !== i) return null;
      if (d.t === 'user') return (B.find((b) => b.type === 'poste' && s(b.data?.poste) === x.id) ?? addBloc(i, 'poste', { poste: x.id }, `p-${x.id}`, near)).id;
      return (B.find((b) => b.type === 'messagerie' && s(b.data?.boite) !== 'Générale' && s(b.data?.poste) === x.id) ?? addBloc(i, 'messagerie', { boite: 'Poste', poste: x.id }, `m-${x.id}`, near)).id;
    }
    if (['grp', 'files', 'svi', 'vm'].includes(d.t)) { const x = src[d.id]; return x?.kind === 'bloc' && x.site === i ? x.id : null; }
    if (d.t === 'ext') return (B.find((b) => b.type === 'renvoi_externe' && DIGITS(s(b.data?.numero)) === d.num) ?? addBloc(i, 'renvoi_externe', { numero: fr(d.num) }, `r-${d.num}`, near)).id;
    if (d.t === 'hang') return (B.find((b) => b.type === 'raccrocher') ?? addBloc(i, 'raccrocher', {}, 'raccrocher', near)).id;
    if (d.t === 'snd') {
      const nom = String(d.id).split('/').pop()!.replace(/[-_]/g, ' ').slice(0, 80), A = P(i).ressources.annonces;
      let a = A.find((x) => s(x.nom).toLowerCase() === nom.toLowerCase());
      if (!a) { a = { id: uniq(i, newId(nom.replace(/ /g, '-'))), nom, statut: 'Reçue' }; A.push(a); }
      return (B.find((b) => b.type === 'annonce' && s(b.data?.annonce) === a!.id && s(b.data?.ensuite) === 'Raccrocher') ?? addBloc(i, 'annonce', { annonce: a.id, ensuite: 'Raccrocher' }, `a-${a.id}`, near)).id;
    }
    return null;
  };
  // Une annonce, un filtre ou des horaires en travers du chemin restent en place : c'est
  // la sortie que Telora a suivie en important le plan qui change.
  const through = (b: SynBloc | undefined): string | null => {
    if (!b) return null;
    if (b.type === 'annonce' && s(b.data?.ensuite) !== 'Raccrocher') return 'suite';
    return b.type === 'filtre_appelant' ? 'autre' : b.type === 'horaires' ? 'ouvert' : null;
  };
  const link = (p: string, i: number, source: string, sortie: string, d: any) => {
    const L = P(i).liens, B = P(i).blocs;
    let from = source, port = sortie;
    for (let n = 0; n < 20; n++) {
      const next = B.find((b) => b.id === L.find((l) => l.source === from && l.sortie === port)?.cible), via = through(next);
      if (d?.t === 'snd' && next?.type === 'annonce' && s(next.data?.ensuite) === 'Raccrocher') return; // l'annonce prévue a été enregistrée dans Telora
      if (!next || !via || next.id === bloc(planSrc)?.id) break;
      from = next.id; port = via;
    }
    const cible = d ? target(i, d, B.find((b) => b.id === from) as any) : null;
    if (d && (!cible || cible === from)) return no(p);
    P(i).liens = L.filter((l) => !(l.source === from && l.sortie === port));
    if (cible) P(i).liens.push({ id: `tl-${from}-${port}`.slice(0, 40), source: from, sortie: port, cible });
    // Deux liens ne partagent pas le même identifiant.
    P(i).liens.forEach((l, k) => { if (P(i).liens.findIndex((x) => x.id === l.id) !== k) l.id = `tl-${k}-${Math.abs(hash(from + port))}`.slice(0, 40); });
  };
  const members = (p: string, i: number, x: string[]) => { const l = x.map((u) => src[u]); if (l.some((y) => y?.kind !== 'poste' || y.site !== i)) no(p); return l.filter((y) => y?.kind === 'poste' && y.site === i).map((y) => y!.id); };

  // Le client passe aux horaires alors que son plan n'en avait pas.
  if (now['p|plan|@'] && !bloc(planSrc)) {
    const h = src[String(now['p|plan|hor'])], n = E.find((e) => e.k === 'n' && e.x?.t === 'plan'), i = n ? conv.numSrc[n.id]?.site ?? 0 : 0;
    if (h?.kind === 'cal' && h.site === i) {
      const b = addBloc(i, 'horaires', { calendrier: h.id }, 'tl-horaires');
      planSrc = { site: i, kind: 'bloc', id: b.id };
      link('p|plan|open', i, b.id, 'ouvert', now['p|plan|open']); link('p|plan|closed', i, b.id, 'ferme', now['p|plan|closed']);
    }
  }

  const dayDone = new Set<string>();
  for (const { p, k, id, f, x } of E) {
    if (f === '@' || (x === undefined && !(k === 'i' && f[0] === 'k'))) continue;
    if (k === 'u') {
      const o = poste(id); if (!o) { no(p); continue; }
      const i = src[id].site;
      if (f === 'who') o.nom = String(x).slice(0, 80);
      if (f === 'ext') put(o, 'numero', x);
      if (f === 'mob') put(o, 'mobile', x);
      if (f === 'mail') put(o, 'email', x);
      if (f === 'fwd') {
        const b = bloc(conv.fwdSrc[id]) ?? P(i).blocs.find((y) => y.type === 'poste' && s(y.data?.poste) === src[id].id);
        if (b) link(p, i, b.id, 'non_reponse', x); else if (x) no(p);
      }
      if (f === 'dev' && x) { o.mac = String(x.mac).toUpperCase().replace(/(..)(?=.)/g, '$1:'); put(o, 'combine', x.pos); put(o, 'serie', x.pos ? null : now[`u|${id}|sn`]); if (!x.pos) delete o.ipui; delete o.sansAppareil; }
      if (f === 'sn' && x && !(now[`u|${id}|dev`] as any)?.pos) o.serie = x;
      continue;
    }
    if (k === 'h') {
      const c = src[id]?.kind === 'cal' ? P(src[id].site).ressources.calendriers.find((y) => y.id === src[id].id) : undefined;
      if (!c) { no(p); continue; }
      if (f === 'name') c.nom = untag(String(x), src[id].site).slice(0, 80);
      if (f === 'days') {
        const sem: Record<string, V> = {};
        (x as number[][][]).forEach((l, d) => {
          if (l.length > 2) no(p);
          if (l[0]) sem[JOURS[d]] = l.length === 1 ? { amFrom: hm(l[0][0]), [l[0][1] <= 13 ? 'amTo' : 'pmTo']: hm(l[0][1]) } : { amFrom: hm(l[0][0]), amTo: hm(l[0][1]), pmFrom: hm(l[1][0]), pmTo: hm(l[1][1]) };
        });
        put(c, 'semaine', Object.keys(sem).length ? sem : null);
      }
      if ((f === 'hol' || f === 'exc') && !dayDone.has(id)) {
        dayDone.add(id);
        const hol = (now[`h|${id}|hol`] as string[]) ?? [], exc = (now[`h|${id}|exc`] as { d: string; mode: string }[]) ?? [];
        const all = FERIES_FIXES.every((d) => hol.includes(d));
        if (exc.some((e) => e.mode === 'am')) no(`h|${id}|exc`);
        c.feries = all ? 'Oui' : 'Non';
        put(c, 'fermetures', closedText([...hol.filter((d) => !all || !FERIES_FIXES.includes(d)), ...exc.filter((e) => e.mode === 'closed').map((e) => e.d)]));
      }
      continue;
    }
    if (k === 'p') {
      const b = bloc(planSrc); if (!b) { no(p); continue; }
      if (f === 'open' || f === 'closed') link(p, planSrc!.site, b.id, f === 'open' ? 'ouvert' : 'ferme', x);
      if (f === 'hor') { const c = src[x]; if (c?.kind === 'cal' && c.site === planSrc!.site) b.data.calendrier = c.id; else no(p); }
      continue;
    }
    if (k === 'n') {
      const from = conv.numSrc[id];
      if (from?.kind === 'poste') {
        // Ligne directe d'un poste : elle suit le poste, sinon elle devient un numéro à part.
        const o = P(from.site).ressources.postes.find((y) => y.id === from.id), t = x?.t === 'user' ? poste(x.id) : undefined;
        if (o) delete o.sda;
        if (t && !s(t.sda)) { t.sda = fr(id); continue; }
      }
      if (!from && x?.t === 'user' && poste(x.id) && !s(poste(x.id)!.sda)) { poste(x.id)!.sda = fr(id); continue; }
      let i = from?.site ?? src[x?.id ?? x?.u]?.site ?? planSrc?.site ?? 0;
      let b = from?.kind === 'bloc' ? bloc(from) : undefined;
      if (b) {
        // Numéro sorti d'une liste : il part seul vers sa nouvelle destination.
        const l = expandNums(s(b.data.numeros));
        const together = l.every((y) => JSON.stringify(now[`n|${DIGITS(y)}|d`]) === JSON.stringify(x));
        if (l.length > 1 && !together) { b.data.numeros = l.filter((y) => DIGITS(y) !== id).join(', '); b = undefined; }
      }
      b ??= addBloc(i, 'numero', { numeros: fr(id) }, `tl-n-${id}`);
      if (x?.t === 'plan') {
        const h = bloc(planSrc);
        if (!h || planSrc!.site !== i) { no(p); continue; }
        P(i).liens = P(i).liens.filter((l) => !(l.source === b!.id && l.sortie === 'suite'));
        P(i).liens.push({ id: `tl-${b.id}-suite`.slice(0, 40), source: b.id, sortie: 'suite', cible: h.id });
      } else {
        // Il quitte les horaires : son lien les saute au lieu de les traverser.
        P(i).liens = P(i).liens.filter((l) => !(l.source === b!.id && l.sortie === 'suite' && l.cible === planSrc?.id));
        link(p, i, b.id, 'suite', x);
      }
      continue;
    }
    const at = src[id], b = bloc(at); if (!b) { no(p); continue; }
    const i = at.site, d = b.data;
    if (f === 'name') b.nom = untag(String(x), i).slice(0, 80);
    if (f === 'ext') put(d, 'numero', x);
    if (f === 'mail') put(d, 'email', x);
    if (f === 'ring') d.sonnerie = x;
    if (f === 'max') d.attenteMax = x * 60;
    if (f === 'pos') d.annoncePosition = x ? 'Oui' : 'Non';
    if (f === 'strat') { const v = (k === 'g' ? GRP : QUEUE)[x]; if (v) d.strategie = v; else no(p); }
    if (f === 'members') put(d, k === 'g' ? 'membres' : 'agents', members(p, i, x ?? []));
    if (f === 'over') link(p, i, b.id, k === 'g' ? 'pas_reponse' : 'debordement', x);
    if (f === 'timeout') link(p, i, b.id, 'pas_saisie', x);
    if (f === 'invalid') link(p, i, b.id, 'invalide', x);
    if (k === 'i' && /^k.$/.test(f)) {
      const key = f.slice(1), t = Array.isArray(d.touches) ? d.touches.map(String) : [];
      if (x) { if (!t.includes(key)) d.touches = [...t, key]; link(p, i, b.id, `touche_${key}`, x); }
      else { d.touches = t.filter((y) => y !== key); P(i).liens = P(i).liens.filter((l) => !(l.source === b.id && l.sortie === `touche_${key}`)); }
    }
  }

  // Retraits, en dernier : plus rien ne doit viser ce qui part.
  const drop = (i: number, bid: string) => { P(i).blocs = P(i).blocs.filter((b) => b.id !== bid); P(i).liens = P(i).liens.filter((l) => l.source !== bid && l.cible !== bid); };
  for (const { k, id, x } of E.filter((e) => e.f === '@' && !e.x)) {
    if (x) continue;
    const at = src[id];
    if (k === 'u' && at?.kind === 'poste') {
      const R = P(at.site).ressources;
      R.postes = R.postes.filter((y) => y.id !== at.id);
      for (const y of R.postes) if (Array.isArray(y.blf)) put(y, 'blf', y.blf.filter((z) => z !== at.id));
      for (const b of [...P(at.site).blocs]) {
        if ((b.type === 'poste' || (b.type === 'messagerie' && s(b.data?.boite) !== 'Générale')) && s(b.data?.poste) === at.id) drop(at.site, b.id);
        for (const m of ['membres', 'agents']) if (Array.isArray(b.data?.[m])) put(b.data, m, (b.data[m] as string[]).filter((z) => z !== at.id));
      }
    } else if (k === 'h' && at?.kind === 'cal') {
      const R = P(at.site).ressources;
      if (P(at.site).blocs.some((b) => b.type === 'horaires' && s(b.data?.calendrier) === at.id)) no(`h|${id}|@`); else R.calendriers = R.calendriers.filter((y) => y.id !== at.id);
    } else if (k === 'n') {
      const from = conv.numSrc[id]; if (!from) continue;
      if (from.kind === 'poste') { const o = P(from.site).ressources.postes.find((y) => y.id === from.id); if (o) delete o.sda; continue; }
      const b = bloc(from); if (!b) continue;
      const l = expandNums(s(b.data.numeros)).filter((y) => DIGITS(y) !== id);
      if (l.length) b.data.numeros = l.join(', '); else drop(from.site, b.id);
    } else if (at?.kind === 'bloc') drop(at.site, at.id);
  }
  return { sites, manual: [...manual], ids };
}
const hash = (x: string) => [...x].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);
