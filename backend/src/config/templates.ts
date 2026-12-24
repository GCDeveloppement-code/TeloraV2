// Modèles d'installation : structure de départ d'un client (rôles, groupes, files, menus, boîtes,
// horaires, chemin des appels), sans aucune personne, aucun numéro ni aucun son. Poser un modèle ajoute
// ses éléments au BROUILLON du client : tout reste modifiable, rien ne part dans Wazo avant « Publier ».
// Fonctions pures, testées dans test/templates.test.js.
import { isEmergency } from '../common/emergency';
import { stored } from '../settings/store';
import { type callDefaults, GROUP_STRATS, QUEUE_STRATS } from './call-defaults';
import { type Config, type Dest, isTemp } from './config.types';

export type TDestType = 'grp' | 'files' | 'svi' | 'vm' | 'role' | 'ext' | 'hang';
export interface TDest { t: TDestType; id?: string; num?: string }
export interface TRole { id: string; name: string; n: number }
export interface TGrp { id: string; name: string; strat: string; ring: number; roles: string[]; over: TDest | null }
export interface TFile { id: string; name: string; strat: string; max: number; pos: boolean; roles: string[]; over: TDest | null }
export interface TSvi { id: string; name: string; say: string; keys: { k: string; d: TDest | null }[]; timeout: TDest | null; invalid: TDest | null }
export interface TVm { id: string; name: string; roles: string[] }
export interface THor { name: string; days: [number, number][][]; hol: boolean }
export interface Template { id: string; l: string; roles: TRole[]; grp: TGrp[]; files: TFile[]; svi: TSvi[]; vm: TVm[]; hor: THor; plan: { open: TDest | null; closed: TDest | null } }

// ---------- modèles d'origine ----------
const to = (t: TDestType, id?: string): TDest => (id ? { t, id } : { t });
const week = (days: number[], ...bands: [number, number][]) => [0, 1, 2, 3, 4, 5, 6].map((d) => (days.includes(d) ? bands.map((b) => [...b] as [number, number]) : []));
const WD = [0, 1, 2, 3, 4], vmG = to('vm', 'gen');
const general = (...roles: string[]): TVm => ({ id: 'gen', name: 'Messagerie générale', roles });
export const DEFAULT_TEMPLATES: Template[] = [
  { id: 'bureau', l: 'Bureau simple', roles: [{ id: 'equipe', name: 'Équipe', n: 3 }],
    grp: [{ id: 'tous', name: 'Bureau', strat: 'all', ring: 25, roles: ['equipe'], over: vmG }], files: [], svi: [], vm: [general('equipe')],
    hor: { name: 'Bureaux', days: week(WD, [9, 12.5], [14, 17.5]), hol: true }, plan: { open: to('grp', 'tous'), closed: vmG } },
  { id: 'cabinet', l: 'Cabinet', roles: [{ id: 'secretariat', name: 'Secrétariat', n: 1 }, { id: 'praticien', name: 'Praticien', n: 2 }],
    grp: [{ id: 'secretariat', name: 'Secrétariat', strat: 'all', ring: 25, roles: ['secretariat'], over: vmG }, { id: 'praticiens', name: 'Praticiens', strat: 'all', ring: 20, roles: ['praticien'], over: to('grp', 'secretariat') }],
    files: [], svi: [{ id: 'accueil', name: 'Accueil', say: 'Bonjour, bienvenue chez {client}. Pour prendre ou modifier un rendez-vous, tapez 1. Pour joindre un praticien, tapez 2.',
      keys: [{ k: '1', d: to('grp', 'secretariat') }, { k: '2', d: to('grp', 'praticiens') }], timeout: to('grp', 'secretariat'), invalid: to('grp', 'secretariat') }],
    vm: [general('secretariat')], hor: { name: 'Cabinet', days: week(WD, [9, 12.5], [14, 18]), hol: true }, plan: { open: to('svi', 'accueil'), closed: vmG } },
  { id: 'ecole', l: 'École', roles: [{ id: 'secretariat', name: 'Secrétariat', n: 1 }, { id: 'direction', name: 'Direction', n: 1 }, { id: 'vie', name: 'Vie scolaire', n: 1 }],
    grp: [{ id: 'secretariat', name: 'Secrétariat', strat: 'all', ring: 25, roles: ['secretariat'], over: vmG }, { id: 'direction', name: 'Direction', strat: 'all', ring: 20, roles: ['direction'], over: to('grp', 'secretariat') }, { id: 'vie', name: 'Vie scolaire', strat: 'all', ring: 25, roles: ['vie'], over: to('vm', 'absences') }],
    files: [], svi: [{ id: 'accueil', name: 'Accueil', say: 'Bonjour, vous êtes bien à {client}. Pour signaler une absence, tapez 1. Pour la vie scolaire, tapez 2. Pour le secrétariat, tapez 3. Pour la direction, tapez 4.',
      keys: [{ k: '1', d: to('vm', 'absences') }, { k: '2', d: to('grp', 'vie') }, { k: '3', d: to('grp', 'secretariat') }, { k: '4', d: to('grp', 'direction') }], timeout: to('grp', 'secretariat'), invalid: to('grp', 'secretariat') }],
    vm: [general('secretariat'), { id: 'absences', name: 'Absences', roles: ['vie', 'secretariat'] }],
    hor: { name: 'École', days: week(WD, [8, 12], [13.5, 16.5]).map((d, i) => (i === 2 ? [[8, 12]] : d)) as [number, number][][], hol: true }, plan: { open: to('svi', 'accueil'), closed: vmG } },
  { id: 'ehpad', l: 'EHPAD', roles: [{ id: 'accueil', name: 'Accueil', n: 1 }, { id: 'soins', name: 'Soins', n: 2 }, { id: 'garde', name: 'Garde', n: 1 }],
    // Un appel ne tombe sur la messagerie qu'après l'équipe de garde, de jour comme de nuit.
    grp: [{ id: 'accueil', name: 'Accueil', strat: 'all', ring: 30, roles: ['accueil'], over: to('grp', 'soins') }, { id: 'soins', name: 'Soins', strat: 'all', ring: 30, roles: ['soins'], over: to('grp', 'garde') }, { id: 'garde', name: 'Garde', strat: 'all', ring: 45, roles: ['garde'], over: vmG }],
    files: [], svi: [], vm: [general('accueil', 'soins')], hor: { name: 'Accueil', days: week([0, 1, 2, 3, 4, 5, 6], [9, 18]), hol: true }, plan: { open: to('grp', 'accueil'), closed: to('grp', 'garde') } },
  { id: 'commerce', l: 'Commerce', roles: [{ id: 'vente', name: 'Vente', n: 2 }], grp: [],
    files: [{ id: 'clients', name: 'Clients', strat: 'long', max: 2, pos: true, roles: ['vente'], over: vmG }], svi: [], vm: [general('vente')],
    hor: { name: 'Magasin', days: week([0, 1, 2, 3, 4, 5], [9, 12.5], [14, 19]), hol: true }, plan: { open: to('files', 'clients'), closed: vmG } },
];
export const templates = (): Template[] => stored<Template[]>('clients.templates') ?? DEFAULT_TEMPLATES;

// ---------- contrôle ----------
const LISTS = ['roles', 'grp', 'files', 'svi', 'vm'] as const;
const KEYS = '1234567890*#';
export function checkTemplates(v: unknown): Template[] {
  const bad = (m: string): never => { throw new Error(m); };
  if (!Array.isArray(v) || v.length > 40) return bad('Modèles : liste de 40 au plus attendue');
  const text = (w: string, x: unknown, max: number, min = 1) => {
    const s = typeof x === 'string' ? x.trim() : bad(`${w} : texte attendu`);
    // eslint-disable-next-line no-control-regex
    return s.length < min || s.length > max || /[\x00-\x1f\x7f]/.test(s) ? bad(`${w} : ${min} à ${max} caractères attendus`) : s;
  };
  const ids = new Set<string>(), names = new Set<string>();
  return v.map((x: any): Template => {
    const l = text('Nom du modèle', x?.l, 40), W = `Modèle ${l}`;
    const idOf = (o: any, seen: Set<string>) => (typeof o?.id === 'string' && /^[a-z0-9-]{1,32}$/.test(o.id) && !seen.has(o.id) ? (seen.add(o.id), o.id as string) : bad(`${W} : identifiant invalide ou en double`));
    const id = idOf(x, ids);
    if (names.has(l.toLowerCase())) bad(`${l} : deux modèles portent ce nom`);
    names.add(l.toLowerCase());
    const known = {} as Record<(typeof LISTS)[number], Set<string>>;
    for (const k of LISTS) { if (!Array.isArray(x[k]) || x[k].length > 20) bad(`${W} : 20 éléments au plus par type`); known[k] = new Set(); for (const o of x[k]) idOf(o, known[k]); }
    const nm = (o: any) => text(`${W}, nom`, o.name, 60);
    const int = (w: string, n: unknown, a: number, b: number) => (Number.isInteger(n) && (n as number) >= a && (n as number) <= b ? (n as number) : bad(`${W}, ${w} : ${a} à ${b}`));
    const one = (w: string, s: unknown, o: [string, string][]) => (o.some(([k]) => k === s) ? (s as string) : bad(`${W}, ${w} : choix inconnu`));
    const roles = (o: any): string[] => (Array.isArray(o.roles) && o.roles.every((r: any) => known.roles.has(r)) && new Set(o.roles).size === o.roles.length ? [...o.roles] : bad(`${W}, ${o.name} : rôle inconnu`));
    const dest = (d: any, w: string, self?: string): TDest | null => {
      if (d === null || d === undefined) return null;
      if (d.t === 'hang') return { t: 'hang' };
      if (d.t === 'ext') { const num = String(d.num ?? '').replace(/[\s.\-()]/g, ''); return /^(0[1-9]\d{8}|00\d{8,15}|\+\d{8,15})$/.test(num) ? { t: 'ext', num } : bad(`${W}, ${w} : numéro externe à 10 chiffres attendu`); }
      const set = d.t === 'role' ? known.roles : ['grp', 'files', 'svi', 'vm'].includes(d.t) ? known[d.t as 'grp'] : null;
      if (!set?.has(d.id)) return bad(`${W}, ${w} : destination introuvable`);
      if (self === `${d.t}:${d.id}`) return bad(`${W}, ${w} : l’appel reviendrait au même endroit`);
      return { t: d.t, id: d.id };
    };
    const hour = (n: unknown) => typeof n === 'number' && n >= 0 && n <= 24 && Number.isInteger(n * 4);
    const days = x.hor?.days;
    if (!Array.isArray(days) || days.length !== 7) bad(`${W}, horaires : sept jours attendus`);
    for (const d of days) {
      if (!Array.isArray(d) || d.length > 4) bad(`${W}, horaires : quatre tranches au plus par jour`);
      let end = -1;
      for (const b of d) { if (!Array.isArray(b) || b.length !== 2 || !b.every(hour) || b[1] <= b[0] || b[0] <= end) bad(`${W}, horaires : tranches au quart d’heure, dans l’ordre et sans se croiser`); end = b[1]; }
    }
    return {
      id, l,
      roles: x.roles.map((o: any) => ({ id: o.id, name: nm(o), n: int('nombre de personnes', o.n, 0, 30) })),
      grp: x.grp.map((o: any) => ({ id: o.id, name: nm(o), strat: one('sonnerie', o.strat, GROUP_STRATS), ring: int('durée de sonnerie', o.ring, 5, 120), roles: roles(o), over: dest(o.over, o.name, `grp:${o.id}`) })),
      files: x.files.map((o: any) => ({ id: o.id, name: nm(o), strat: one('répartition', o.strat, QUEUE_STRATS), max: int('attente maximale', o.max, 1, 120), pos: o.pos === true, roles: roles(o), over: dest(o.over, o.name, `files:${o.id}`) })),
      svi: x.svi.map((o: any) => {
        if (!Array.isArray(o.keys) || o.keys.some((k: any) => typeof k?.k !== 'string' || k.k.length !== 1 || !KEYS.includes(k.k)) || new Set(o.keys.map((k: any) => k.k)).size !== o.keys.length) bad(`${W}, ${o.name} : touche inconnue ou en double`);
        return { id: o.id, name: nm(o), say: text(`${W}, texte de l’annonce`, o.say ?? '', 500, 0), keys: o.keys.map((k: any) => ({ k: k.k, d: dest(k.d, `${o.name}, touche ${k.k}`) })), timeout: dest(o.timeout, o.name), invalid: dest(o.invalid, o.name) };
      }),
      vm: x.vm.map((o: any) => ({ id: o.id, name: nm(o), roles: roles(o) })),
      hor: { name: text(`${W}, horaires`, x.hor.name, 60), days: days.map((d: any) => d.map((b: any) => [b[0], b[1]])), hol: x.hor.hol === true },
      plan: { open: dest(x.plan?.open, 'quand c’est ouvert'), closed: dest(x.plan?.closed, 'quand c’est fermé') },
    };
  });
}

// ---------- poser un modèle ----------
// key : personne déjà chez le client ; who : personne à créer. ext vide : premier numéro libre.
export interface Person { who?: string; key?: string; role: string; ext?: string }
export interface ApplyOpt { client: string; mainNumber: string | null; people: Person[]; wire: boolean; from: number; defaults: ReturnType<typeof callDefaults>; tag: string }
const digits = (s: string) => (s || '').replace(/\D/g, '');
const pretty = (s: string) => (/^0\d{9}$/.test(s) ? s.replace(/(\d{2})(?=\d)/g, '$1 ') : s);

export function applyTemplate(T: Template, base: Config, o: ApplyOpt): Config {
  const D: Config = JSON.parse(JSON.stringify(base)), todo: string[] = [];
  // tag : identifiants provisoires uniques, même si le modèle est posé deux fois.
  const id = (t: 'grp' | 'files' | 'svi' | 'vm', x: string) => `new-${t}-${o.tag}${(T[t] as { id: string }[]).findIndex((e) => e.id === x)}`;
  const used = new Set([...D.users.filter((u) => !D.hid.includes(u.key)).map((u) => D.uo[u.key]?.ext ?? u.ext), ...D.xu.map((x) => x.ext), ...D.grp.map((x) => x.ext), ...D.files.map((x) => x.ext), ...D.svi.map((x) => x.ext), ...D.vm.filter((v) => v.kind === 'grp').map((v) => v.ext)].filter(Boolean).map(String));
  const free = (n: number) => { while (used.has(String(n)) || isEmergency(String(n))) n++; used.add(String(n)); return String(n); };

  // Personnes : les numéros choisis d'abord, pour ne pas les donner à quelqu'un d'autre.
  const roles = new Set(T.roles.map((r) => r.id)), by = new Map<string, string[]>();
  const people = o.people.filter((p) => p.key || p.who?.trim());
  for (const p of people) {
    if (p.role && !roles.has(p.role)) throw new Error('Rôle inconnu : recharge la page');
    if (p.key) { if (D.hid.includes(p.key) || !(D.users.some((u) => u.key === p.key) || D.xu.some((x) => x.key === p.key))) throw new Error('Utilisateur introuvable : recharge la page'); continue; }
    if (!p.ext) continue;
    if (!/^[1-9]\d{1,5}$/.test(p.ext)) throw new Error(`${p.who} : numéro interne de 2 à 6 chiffres attendu`);
    if (isEmergency(p.ext)) throw new Error(`${p.who} : le ${p.ext} est un numéro d’urgence`);
    if (used.has(p.ext)) throw new Error(`${p.who} : le ${p.ext} est déjà pris`);
    used.add(p.ext);
  }
  people.forEach((p, i) => {
    let key = p.key;
    if (!key) {
      key = `new-u-${o.tag}${i}`; const who = p.who!.trim(), ext = p.ext || free(o.from);
      D.xu.push({ key, who, ext });
      D.vm.push({ id: `vu${key}`, name: who, kind: 'perso', ext, owners: [key], mail: true, email: '', greet: '' });
    }
    if (p.role && !by.get(p.role)?.includes(key)) by.set(p.role, [...(by.get(p.role) ?? []), key]);
  });
  const who = (rs: string[]) => [...new Set(rs.flatMap((r) => by.get(r) ?? []))];
  const dest = (d: TDest | null, l: string): Dest | null => {
    if (!d) return null;
    if (d.t === 'hang') return { t: 'hang' };
    if (d.t === 'ext') return { t: 'ext', num: pretty(d.num!) };
    if (d.t !== 'role') return { t: d.t, id: id(d.t, d.id!) };
    const k = by.get(d.id!)?.[0];
    if (!k) todo.push(`${l} : personne avec le rôle « ${T.roles.find((r) => r.id === d.id)?.name} », destination à choisir`);
    return k ? { t: 'user', id: k } : null;
  };

  const F = o.defaults.first;
  for (const g of T.grp) D.grp.push({ id: id('grp', g.id), name: g.name, ext: free(F.grp), strat: g.strat, ring: g.ring, members: who(g.roles), vm: '', moh: '', over: dest(g.over, `Groupe ${g.name}`) });
  for (const q of T.files) D.files.push({ id: id('files', q.id), name: q.name, ext: free(F.files), strat: q.strat, max: q.max, pos: q.pos, moh: '', agents: who(q.roles), over: dest(q.over, `File ${q.name}`) });
  for (const v of T.vm) D.vm.push({ id: id('vm', v.id), name: v.name, kind: 'grp', ext: free(8600), owners: who(v.roles), mail: false, email: '', greet: '' });
  for (const s of T.svi) {
    D.svi.push({ id: id('svi', s.id), name: s.name, ext: '', greet: '', keys: s.keys.map((k) => ({ k: k.k, d: dest(k.d, `Menu ${s.name}, touche ${k.k}`) })), timeout: dest(s.timeout, `Menu ${s.name}`), invalid: dest(s.invalid, `Menu ${s.name}`) });
    const say = s.say.replaceAll('{client}', o.client);
    todo.push(`Menu ${s.name} : annonce à enregistrer puis à choisir dans le menu${say ? ` (« ${say} »)` : ''}`);
  }

  // Chemin des appels : celui du client n'est remplacé que si c'est demandé.
  if (o.wire) {
    const h = { name: T.hor.name, days: T.hor.days.map((d) => d.map((b) => [...b])), hol: T.hor.hol ? [...o.defaults.holidays] : [], exc: [] };
    // Un client sans horaires a déjà une ligne provisoire (readConfig) : elle est remplie, pas doublée.
    const blank = D.hor.length === 1 && isTemp(D.hor[0].id) ? D.hor[0] : null;
    const hid = blank?.id ?? `new-h-${o.tag}`;
    D.hor = blank ? [{ id: hid, ...h }] : [...D.hor, { id: hid, ...h }];
    D.plan = { hor: hid, open: dest(T.plan.open, 'Quand c’est ouvert'), closed: dest(T.plan.closed, 'Quand c’est fermé') };
    const main = digits(o.mainNumber ?? '');
    if (main && !D.nums.some((n) => digits(n.num).slice(-9) === main.slice(-9))) D.nums.push({ id: `new-n-${o.tag}`, num: pretty(main), type: 'Principal', d: { t: 'plan' } });
  }
  D.tpl = { l: T.l, todo: [...(base.tpl?.todo ?? []), ...todo] };
  return D;
}

// ---------- faire un modèle d'un client ----------
// Ne garde que la structure : ni noms de personnes, ni numéros, ni sons, ni fermetures datées.
export function toTemplate(C: Config, id: string, l: string): { tpl: Template; dropped: string[] } {
  const ids = new Map<string, string>(), dropped = new Set<string>();
  (['grp', 'files', 'svi'] as const).forEach((t) => C[t].forEach((x, i) => ids.set(`${t}:${x.id}`, `${t}-${i + 1}`)));
  const boxes = C.vm.filter((v) => v.kind === 'grp'); boxes.forEach((v, i) => ids.set(`vm:${v.id}`, `vm-${i + 1}`));
  const all = [...C.users.map((u) => u.key), ...C.xu.map((x) => x.key)].filter((k, i, a) => !C.hid.includes(k) && a.indexOf(k) === i);

  // Un rôle par combinaison d'appartenances ; une personne visée directement a le sien.
  const direct = new Set<string>();
  const see = (d: Dest | null) => { if (d?.t === 'user' && d.id) direct.add(d.id); };
  C.grp.forEach((g) => see(g.over)); C.files.forEach((q) => see(q.over)); C.svi.forEach((i) => { i.keys.forEach((k) => see(k.d)); see(i.timeout); see(i.invalid); }); see(C.plan.open); see(C.plan.closed);
  const roles: TRole[] = [], roleOf = new Map<string, string>(), sets = new Map<string, TRole>();
  for (const k of all) {
    const inn = [...C.grp.filter((g) => g.members.includes(k)), ...C.files.filter((q) => q.agents.includes(k))].map((x) => x.name);
    if (!inn.length && !direct.has(k) && !boxes.some((v) => v.owners.includes(k))) continue;
    const sig = direct.has(k) ? `!${k}` : JSON.stringify(inn);
    let r = sets.get(sig);
    if (!r) {
      const want = (direct.has(k) ? 'Personne' : inn.slice(0, 2).join(' et ') || 'Messagerie').slice(0, 50); let name = want;
      for (let n = 2; roles.some((x) => x.name === name); n++) name = `${want} ${n}`;
      r = { id: `role-${roles.length + 1}`, name, n: 0 }; sets.set(sig, r); roles.push(r);
    }
    r.n = Math.min(30, r.n + 1); roleOf.set(k, r.id);
  }
  const rolesOf = (ks: string[]) => [...new Set(ks.map((k) => roleOf.get(k)).filter((x): x is string => !!x))];
  const dest = (d: Dest | null, w: string): TDest | null => {
    if (!d) return null;
    if (d.t === 'hang') return { t: 'hang' };
    const r = d.t === 'user' ? roleOf.get(d.id!) : undefined;
    if (r) return { t: 'role', id: r };
    const x = ids.get(`${d.t}:${d.id}`);
    if (x) return { t: d.t as TDestType, id: x };
    dropped.add(w); return null;
  };
  const cut = (s: string) => s.trim().slice(0, 60) || 'Sans nom', at = (t: string, x: string) => ids.get(`${t}:${x}`)!;
  const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, Math.round(n) || a));
  const strat = (s: string, l: [string, string][]) => (l.some(([k]) => k === s) ? s : l[0][0]);
  const h = C.hor.find((x) => x.id === C.plan.hor) ?? C.hor[0], q4 = (n: number) => Math.round(n * 4) / 4;
  const tpl: Template = {
    id, l, roles,
    grp: C.grp.map((g) => ({ id: at('grp', g.id), name: cut(g.name), strat: strat(g.strat, GROUP_STRATS), ring: clamp(g.ring, 5, 120), roles: rolesOf(g.members), over: dest(g.over, `Groupe ${g.name}`) })),
    files: C.files.map((q) => ({ id: at('files', q.id), name: cut(q.name), strat: strat(q.strat, QUEUE_STRATS), max: clamp(q.max, 1, 120), pos: !!q.pos, roles: rolesOf(q.agents), over: dest(q.over, `File ${q.name}`) })),
    svi: C.svi.map((i) => ({ id: at('svi', i.id), name: cut(i.name), say: '', keys: i.keys.map((k) => ({ k: k.k, d: dest(k.d, `Menu ${i.name}, touche ${k.k}`) })), timeout: dest(i.timeout, `Menu ${i.name}`), invalid: dest(i.invalid, `Menu ${i.name}`) })),
    vm: boxes.map((v) => ({ id: at('vm', v.id), name: cut(v.name), roles: rolesOf(v.owners) })),
    hor: { name: cut(h?.name ?? 'Bureaux'), days: [0, 1, 2, 3, 4, 5, 6].map((d) => (h?.days[d] ?? []).map((b) => [q4(b[0]), q4(b[1])] as [number, number])), hol: !!h?.hol.length },
    plan: { open: dest(C.plan.open, 'Quand c’est ouvert'), closed: dest(C.plan.closed, 'Quand c’est fermé') },
  };
  return { tpl, dropped: [...dropped] };
}
