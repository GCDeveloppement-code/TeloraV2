import type { Config, Dest, Grp, Hor, Ivr, Num, Queue, Vm } from '../config/config.types';
import { normMobile } from '../config/user-fields';
import { isEmergency } from '../common/emergency';
import { phoneInfo } from '../devices/models.catalog';

// Conversion du plan d'appels de Synapse (blocs reliés, ressources) en brouillon
// Telora. Fonction pure : aucun appel à Wazo ici, le brouillon est relu par le
// staging puis publié par l'écran habituel. Tout ce que Telora ne sait pas
// encore représenter est signalé dans `warnings`, jamais ignoré en silence.
//
// Multi-site : tous les sites vont dans le même tenant (les sites s'appellent en
// interne). Le site de chaque utilisateur est gardé par Telora (meta), pas dans
// le nom Wazo de la personne.

export type V = Record<string, unknown>;
export interface SynBloc { id: string; type: string; nom?: string; data: V }
export interface SynLien { id: string; source: string; sortie: string; cible: string }
export interface SynPlan { ressources: { postes: ({ id: string } & V)[]; calendriers: ({ id: string } & V)[]; annonces: ({ id: string } & V)[] }; blocs: SynBloc[]; liens: SynLien[] }
// Appareils scannés au staging : le n° de série d'une borne DECT n'est pas sur le poste
// (qui porte celui du combiné), et les bases radio d'un DM ne sont sur aucun poste.
export interface SynEquip { mac: string; serie?: string; modele?: string; role?: string }
export interface SynSite { id: string; nom: string; plan: SynPlan; equipements?: SynEquip[] }
// pos : place du combiné sur la borne, dont `mac`, `model` et `sn` sont ceux. handset, ipui : le combiné.
export interface Device { mac: string; model: string; sn?: string; pos?: number; handset?: string; ipui?: string }
export interface Keys { auto: boolean; blf: string[]; speed: { label: string; exten: string }[] }
// Élément de Synapse d'où vient un élément du brouillon : sert à y reporter un changement fait dans Telora.
export interface Src { site: number; kind: 'poste' | 'bloc' | 'cal'; id: string }
export interface Converted {
  draft: Config;
  devices: Record<string, Device>;
  sites: { id: string; name: string }[];
  userSite: Record<string, string>;
  warnings: string[];
  // Touches programmables demandées par utilisateur, et bases radio par borne (MAC).
  keys: Record<string, Keys>;
  radio: Record<string, string[]>;
  src: Record<string, Src>;
  fwdSrc: Record<string, Src>;
  numSrc: Record<string, Src>;
  planSrc: Src | null;
}

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(s(v)) || d);
const DIGITS = (x: string) => x.replace(/\D/g, '');
const fmt = (x: string) => { const d = DIGITS(x.replace(/^\+33/, '0')); return d.length === 10 ? d.replace(/(\d{2})(?=\d)/g, '$1 ') : x.trim(); };
const hnum = (x: string) => { const [h, m] = x.split(':').map(Number); return h + (m || 0) / 60; };
const pad = (x: number) => String(x).padStart(2, '0');
export const normMac = (v: unknown) => { const h = s(v).replace(/[^0-9a-f]/gi, '').toLowerCase(); return h.length === 12 ? h.replace(/(..)(?=.)/g, '$1:') : null; };

// « 02 41 00 00 10 à 19 » : une plage donne un numéro par ligne, comme dans Wazo.
export function expandNums(txt: string): string[] {
  return txt.split(/[,;\n/]+/).map((x) => x.trim()).filter(Boolean).flatMap((x) => {
    const m = x.match(/^(.*\d)\s*(?:à|au|-)\s*([\d .]+)$/);
    const a = m ? DIGITS(fmt(m[1])) : '', end = m ? DIGITS(m[2]) : '';
    if (a.length !== 10 || !end || end.length > 10) return [x];
    const from = Number(a), to = Number(a.slice(0, 10 - end.length) + end);
    return to < from || to - from > 999 ? [x] : Array.from({ length: to - from + 1 }, (_, i) => fmt(String(from + i).padStart(10, '0')));
  });
}

export const GRP_STRAT: Record<string, string> = { 'Simultanée': 'all', Cascade: 'seq' };
export const Q_STRAT: Record<string, string> = {
  'Tous en même temps': 'all', 'Le moins récemment appelé': 'long', 'Le moins d’appels': 'few', 'Aléatoire': 'rand', 'Tourniquet avec mémoire': 'rr', 'Linéaire (ordre fixe)': 'seq',
};
export const JOURS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const FERIES_FIXES = ['01/01', '01/05', '08/05', '14/07', '15/08', '01/11', '11/11', '25/12'];

// « 24/12 », « 24/12 au 02/01 » : jours fermés, une ligne par période.
function fermetures(txt: string, warn: (m: string) => void, cal: string) {
  const out: string[] = [];
  for (const line of txt.split(/\n/).map((l) => l.trim()).filter(Boolean)) {
    const m = line.match(/(\d{1,2})\/(\d{1,2})(?:\s*(?:au|-|à)\s*(\d{1,2})\/(\d{1,2}))?/);
    if (!m) { warn(`Calendrier ${cal} : fermeture « ${line} » illisible, à saisir à la main`); continue; }
    const start = new Date(2001, Number(m[2]) - 1, Number(m[1]));
    let end = m[3] ? new Date(2001, Number(m[4]) - 1, Number(m[3])) : start;
    if (end < start) end = new Date(2002, end.getMonth(), end.getDate());
    for (let d = new Date(start), i = 0; d <= end && i < 62; d.setDate(d.getDate() + 1), i++) out.push(`${pad(d.getDate())}/${pad(d.getMonth() + 1)}`);
  }
  return [...new Set(out)];
}

export function convertPlans(sites: SynSite[], base: Config, mainNumber: string | null): Converted {
  const warnings: string[] = [];
  const multi = sites.length > 1;
  const D: Config = { ...base, grp: [], files: [], svi: [], vm: [], nums: [], hor: [], uo: {}, xu: [], hid: [], plan: { open: null, closed: null, hor: '' } };
  const devices: Record<string, Device> = {};
  const userSite: Record<string, string> = {};
  const extUsed = new Map<string, string>();
  const numUsed = new Set<string>();
  let planBloc = '', planSrc: Src | null = null;
  const keys: Converted['keys'] = {}, radio: Converted['radio'] = {}, src: Converted['src'] = {}, fwdSrc: Converted['fwdSrc'] = {}, numSrc: Converted['numSrc'] = {};

  for (const [si, site] of sites.entries()) {
    const P = site.plan;
    const sid = site.id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || 'site';
    const tag = (name: string) => (multi ? `${name} (${site.nom})` : name);
    const warn = (m: string) => warnings.push(multi ? `${site.nom} : ${m}` : m);
    const uKey = (posteId: string) => `new-u-${sid}-${posteId}`;
    const postes = new Map(P.ressources.postes.map((p) => [p.id, p]));
    const known = new Set<string>();
    const equip = new Map((site.equipements ?? []).flatMap((e) => { const m = normMac(e.mac); return m ? [[m, e] as const] : []; }));
    const dm = [...equip].find(([, e]) => e.role === 'base')?.[0];
    if (dm) { const b = [...equip].filter(([, e]) => e.role === 'borne').map(([m]) => m); if (b.length) radio[dm] = b; }

    // ---- Postes : utilisateurs, téléphones, lignes directes
    for (const p of P.ressources.postes) {
      const who = s(p.nom) || 'Sans nom', ext = DIGITS(s(p.numero));
      if (!ext) { warn(`Poste ${who} sans numéro court : ignoré`); continue; }
      if (isEmergency(ext)) { warn(`Poste ${who} : ${ext} est un numéro d’urgence, à renuméroter dans Synapse`); continue; }
      if (extUsed.has(ext)) { warn(`Poste ${who} : le numéro ${ext} est déjà pris par ${extUsed.get(ext)}, à renuméroter dans Synapse`); continue; }
      extUsed.set(ext, who);
      const key = uKey(p.id);
      known.add(p.id);
      D.xu.push({ key, who, ext });
      userSite[key] = site.id;
      src[key] = { site: si, kind: 'poste', id: p.id };
      if (s(p.mobile)) { if (normMobile(s(p.mobile))) D.uo[key] = { mob: normMobile(s(p.mobile))! }; else warn(`Poste ${who} : mobile « ${s(p.mobile)} » illisible`); }
      const mac = normMac(p.mac);
      const eq = mac ? equip.get(mac) : undefined;
      if (mac && (n(p.combine, 0) > 0 || eq?.role === 'base')) {
        // Combiné DECT : le poste Wazo est la borne, le combiné n'y est qu'une place.
        const ipui = s(p.ipui).toUpperCase(), model = s(eq?.modele);
        if (phoneInfo(model).role !== 'borne') warn(`Poste ${who} : modèle de la borne ${mac} inconnu, à préparer dans « Postes »`);
        else devices[key] = { mac, model, ...(s(eq?.serie) ? { sn: s(eq?.serie) } : {}), pos: n(p.combine, 0) || 1, handset: s(p.modele), ...(ipui ? { ipui } : {}) };
      } else if (mac && phoneInfo(s(eq?.modele) || s(p.modele)).role === 'combine') warn(`Poste ${who} : combiné DECT sans emplacement sur sa borne`);
      else if (mac) { const sn = s(p.serie) || s(eq?.serie); devices[key] = { mac, model: s(eq?.modele) || s(p.modele), ...(sn ? { sn } : {}) }; }
      else if (s(p.mac)) warn(`Poste ${who} : adresse MAC « ${s(p.mac)} » invalide`);
      else if (s(p.sansAppareil) !== 'Oui') warn(`Poste ${who} : pas d’adresse MAC, le téléphone sera à attribuer dans « Postes › À attribuer »`);
      if (s(p.email)) D.vm.push({ id: `new-v-${sid}-${p.id}`, name: who, kind: 'perso', ext, owners: [key], mail: true, email: s(p.email), greet: '' });
      if (s(p.sda)) {
        const num = DIGITS(fmt(s(p.sda)));
        if (num && !numUsed.has(num)) { numUsed.add(num); numSrc[num] = { site: si, kind: 'poste', id: p.id }; D.nums.push({ id: `new-n-${sid}-${p.id}`, num: fmt(s(p.sda)), type: `Ligne directe ${who}`, d: { t: 'user', id: key } }); }
      }
      if (mac && !devices[key]?.pos) {
        const speed = (Array.isArray(p.raccourcis) ? p.raccourcis : []).map((x: any) => ({ label: s(x?.nom), exten: s(x?.numero).replace(/[^\d+*#]/g, '') })).filter((x) => x.exten);
        const blf = (Array.isArray(p.blf) ? p.blf : []).filter((x) => x !== p.id).map((x) => uKey(s(x)));
        keys[key] = { auto: !blf.length, blf, speed };
      }
    }
    const userOf = (posteId: unknown) => (known.has(s(posteId)) ? uKey(s(posteId)) : null);
    const persoVm = (posteId: string) => {
      const key = userOf(posteId); if (!key) return null;
      const found = D.vm.find((x) => x.kind === 'perso' && x.owners[0] === key);
      if (found) return found;
      const p = postes.get(posteId)!;
      const v: Vm = { id: `new-v-${sid}-${posteId}`, name: s(p.nom), kind: 'perso', ext: DIGITS(s(p.numero)), owners: [key], mail: false, email: '', greet: '' };
      D.vm.push(v);
      return v;
    };

    // ---- Calendriers
    const horOf = new Map<string, string>();
    for (const c of P.ressources.calendriers) {
      const name = tag(s(c.nom) || 'Horaires');
      const days: number[][][] = [[], [], [], [], [], [], []];
      const sem = (c.semaine ?? {}) as Record<string, Record<string, string>>;
      JOURS.forEach((j, i) => {
        const x = sem[j]; if (!x) return;
        if (x.amFrom && x.amTo) days[i].push([hnum(x.amFrom), hnum(x.amTo)]);
        if (x.pmFrom && x.pmTo) days[i].push([hnum(x.pmFrom), hnum(x.pmTo)]);
        if (x.amFrom && !x.amTo && x.pmTo) days[i].push([hnum(x.amFrom), hnum(x.pmTo)]);
      });
      const hol = s(c.feries) === 'Oui' ? [...FERIES_FIXES] : [];
      if (hol.length) warn(`Calendrier ${name} : lundi de Pâques, Ascension et lundi de Pentecôte changent chaque année, à ajouter en fermeture exceptionnelle`);
      const exc = fermetures(s(c.fermetures), warn, name).filter((d) => !hol.includes(d)).map((d) => ({ id: `x${d}`, d, l: 'Fermeture exceptionnelle', mode: 'closed' as const }));
      const id = `new-h-${sid}-${c.id}`;
      D.hor.push({ id, name, days, hol, exc } satisfies Hor);
      horOf.set(c.id, id);
      src[id] = { site: si, kind: 'cal', id: c.id };
    }

    // ---- Schéma : chaque bloc devient une destination Telora
    const blocs = new Map(P.blocs.map((b) => [b.id, b]));
    const out = (b: SynBloc, sortie: string) => P.liens.find((l) => l.source === b.id && l.sortie === sortie)?.cible ?? null;
    const made = new Map<string, Dest>();
    const reached = new Set<string>();
    const from = (tmp: string, b: SynBloc) => { src[tmp] = { site: si, kind: 'bloc', id: b.id }; };
    const nameOf = (b: SynBloc, d: string) => tag(s(b.nom) || d);

    const dest = (id: string | null, seen: Set<string>): Dest | null => {
      if (!id) return null;
      const b = blocs.get(id);
      if (!b) return null;
      reached.add(id);
      if (made.has(id)) return made.get(id)!;
      if (seen.has(id)) { warn(`Boucle dans le schéma autour de « ${b.nom || b.type} » : à vérifier`); return null; }
      const path = new Set(seen).add(id);
      const next = (sortie: string) => dest(out(b, sortie), path);
      const d = b.data ?? {};
      switch (b.type) {
        case 'poste': {
          const key = userOf(d.poste);
          if (!key) { warn(`Bloc poste « ${b.nom || id} » sans poste valide`); return null; }
          const r: Dest = { t: 'user', id: key }; made.set(id, r);
          fwdSrc[key] ??= { site: si, kind: 'bloc', id };
          const nr = out(b, 'non_reponse');
          const tb = nr ? blocs.get(nr) : null;
          if (tb?.type === 'messagerie' && s(tb.data?.boite) !== 'Générale' && s(tb.data?.poste) === s(d.poste)) persoVm(s(d.poste));
          else if (nr && !D.uo[key]?.fwd) { const f = dest(nr, path); if (f) D.uo[key] = { ...D.uo[key], fwd: f }; }
          if (out(b, 'occupe') || out(b, 'injoignable')) warn(`Poste ${s(postes.get(s(d.poste))?.nom)} : renvois sur occupé ou injoignable à régler dans « Présence et renvois »`);
          return r;
        }
        case 'groupe': {
          const g: Grp = { id: `new-g-${sid}-${id}`, name: nameOf(b, 'Groupe'), ext: DIGITS(s(d.numero)), strat: GRP_STRAT[s(d.strategie)] ?? 'all', ring: n(d.sonnerie, 20),
            members: (Array.isArray(d.membres) ? d.membres : []).map(userOf).filter((x): x is string => !!x), vm: '', moh: '', over: null };
          const r: Dest = { t: 'grp', id: g.id }; made.set(id, r); D.grp.push(g); from(g.id, b);
          g.over = next('pas_reponse');
          return r;
        }
        case 'file': {
          const q: Queue = { id: `new-q-${sid}-${id}`, name: nameOf(b, 'File d’attente'), ext: DIGITS(s(d.numero)), strat: Q_STRAT[s(d.strategie)] ?? 'long',
            max: Math.max(1, Math.round(n(d.attenteMax, 120) / 60)), pos: s(d.annoncePosition) === 'Oui', moh: '',
            agents: (Array.isArray(d.agents) ? d.agents : []).map(userOf).filter((x): x is string => !!x), over: null };
          const r: Dest = { t: 'files', id: q.id }; made.set(id, r); D.files.push(q); from(q.id, b);
          q.over = next('debordement');
          if (d.annonceEntree || d.musique || d.annoncePeriodique) warn(`File ${q.name} : annonces et musique à déposer dans « Sons et messageries »`);
          return r;
        }
        case 'svi': {
          const i: Ivr = { id: `new-i-${sid}-${id}`, name: nameOf(b, 'SVI'), ext: DIGITS(s(d.numero)), greet: '', keys: [], timeout: null, invalid: null };
          const r: Dest = { t: 'svi', id: i.id }; made.set(id, r); D.svi.push(i); from(i.id, b);
          for (const k of Array.isArray(d.touches) ? d.touches.map(String) : []) i.keys.push({ k, d: next(`touche_${k}`) });
          i.timeout = next('pas_saisie'); i.invalid = next('invalide');
          warn(`SVI ${i.name} : annonce du menu à déposer puis à choisir dans le SVI`);
          return r;
        }
        case 'messagerie': {
          if (s(d.boite) !== 'Générale' && s(d.poste)) {
            const v = persoVm(s(d.poste));
            if (v) { if (s(d.email) && !v.email) { v.mail = true; v.email = s(d.email); } return { t: 'vm', id: v.id }; }
          }
          const v: Vm = { id: `new-v-${sid}-${id}`, name: nameOf(b, 'Messagerie générale'), kind: 'grp', ext: '', owners: [], mail: !!s(d.email), email: s(d.email), greet: '' };
          D.vm.push(v); from(v.id, b);
          const r: Dest = { t: 'vm', id: v.id }; made.set(id, r); return r;
        }
        case 'renvoi_externe': return s(d.numero) ? { t: 'ext', num: fmt(s(d.numero)) } : null;
        case 'raccrocher': return { t: 'hang' };
        case 'aller_a': return dest(s(d.cible) || null, path);
        case 'annonce': {
          const a = P.ressources.annonces.find((x) => x.id === s(d.annonce));
          warn(`Annonce « ${s(a?.nom) || b.nom || 'sans nom'} » : à déposer dans Telora puis à remettre dans le chemin d’appel${s(a?.texte) ? ` (texte : « ${s(a?.texte).slice(0, 120)} »)` : ''}`);
          return s(d.ensuite) === 'Raccrocher' ? { t: 'hang' } : next('suite');
        }
        case 'horaires':
          warn(`Bloc horaires « ${b.nom || id} » au milieu du schéma : Telora n’applique qu’un horaire au plan d’appel, seule la branche « Ouvert » est reprise`);
          return next('ouvert');
        case 'filtre_appelant':
          warn(`Filtre appelant « ${b.nom || id} » : à régler dans « Sécurité › Liste noire », seule la branche « Autre appelant » est reprise`);
          return next('autre');
        case 'forcage': {
          warn(`Interrupteur « ${b.nom || id} » : utiliser « Fermer maintenant » dans Telora, seule la première branche est reprise`);
          const first = P.liens.find((l) => l.source === b.id);
          return first ? dest(first.cible, path) : null;
        }
        default:
          warn(`Bloc « ${b.nom || b.type} » (${b.type}) pas encore repris par Telora : à créer à la main`);
          return null;
      }
    };

    // ---- Entrées : numéros appelés
    for (const b of P.blocs.filter((x) => x.type === 'numero')) {
      const list = expandNums(s(b.data?.numeros));
      if (!list.length) { warn(`Bloc numéro « ${b.nom || b.id} » sans numéro`); continue; }
      const nx = out(b, 'suite');
      const target = nx ? blocs.get(nx) : null;
      let d: Dest | null;
      if (target?.type === 'horaires') {
        const cal = horOf.get(s(target.data?.calendrier));
        if (!cal) { warn(`Horaires « ${target.nom || target.id} » sans calendrier : branche « Ouvert » seule`); d = dest(out(target, 'ouvert'), new Set()); }
        else if (!planBloc || planBloc === target.id) {
          if (!planBloc) {
            planBloc = target.id; planSrc = { site: si, kind: 'bloc', id: target.id };
            D.plan = { hor: cal, open: dest(out(target, 'ouvert'), new Set([target.id])), closed: dest(out(target, 'ferme'), new Set([target.id])) };
            if (out(target, 'ferie')) warn('Branche « Férié » : Telora applique la branche « Fermé » les jours fériés');
          }
          d = { t: 'plan' };
        } else {
          warn(`Numéro ${list.join(', ')} : il a ses propres horaires, Telora n’en gère qu’un par client. Branche « Ouvert » reprise, à vérifier`);
          d = dest(out(target, 'ouvert'), new Set([target.id]));
        }
      } else d = dest(nx, new Set());
      for (const raw of list) {
        const num = DIGITS(fmt(raw));
        if (numUsed.has(num)) { D.nums = D.nums.filter((x) => DIGITS(x.num) !== num); }
        numUsed.add(num); numSrc[num] = { site: si, kind: 'bloc', id: b.id };
        const isMain = !!mainNumber && num.slice(-9) === DIGITS(mainNumber).slice(-9);
        D.nums.push({ id: `new-n-${sid}-${b.id}-${num.slice(-6)}`, num: fmt(raw), type: isMain ? 'Principal' : tag(s(b.nom) || 'Numéro'), d } satisfies Num);
      }
    }
    for (const b of P.blocs) if (b.type !== 'numero' && b.type !== 'horaires' && !reached.has(b.id)) warn(`Bloc « ${b.nom || b.type} » relié à aucun numéro : non repris`);
  }

  // Sans liste de supervision dans le plan : tous les collègues, jamais soi-même.
  for (const [k, v] of Object.entries(keys)) v.blf = v.auto ? D.xu.map((u) => u.key).filter((u) => u !== k).slice(0, 24) : v.blf.filter((u) => u !== k && userSite[u]);

  if (!D.hor.length) { D.hor = base.hor.length ? base.hor : []; warnings.push('Aucun calendrier dans Synapse : horaires de bureau par défaut'); }
  if (!D.plan.hor) D.plan.hor = D.hor[0]?.id ?? '';
  if (!D.nums.length) warnings.push('Aucun numéro dans le plan d’appels : les numéros entrants seront à ajouter');
  return { draft: D, devices, sites: sites.map((x) => ({ id: x.id, name: x.nom })), userSite, warnings, keys, radio, src, fwdSrc, numSrc, planSrc };
}
