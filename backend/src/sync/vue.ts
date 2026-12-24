import type { Config, Dest, Hor, Vm } from '../config/config.types';
import { normMobile } from '../config/user-fields';
import { same, stable } from '../config/periods';

// Ce que Synapse et Telora ont en commun, mis à plat : un chemin par réglage.
// « u|<clé>|who », « g|<id>|members », « n|<chiffres>|d »… Le chemin « …|@ » dit
// que l'élément existe. Comparer trois vues (la dernière commune, celle de Telora,
// celle de Synapse) dit qui a changé quoi, réglage par réglage.
export type Vue = Record<string, unknown>;
export type Devs = Record<string, { mac: string; pos?: number; sn?: string; handset?: string; ipui?: string }>;

const DIGITS = (x: string) => x.replace(/\D/g, '');
const persoOf = (c: Config, k: string) => c.vm.find((v) => v.kind === 'perso' && v.owners[0] === k);

// Destination sans ce qui change d'une lecture à l'autre. Une boîte personnelle est
// désignée par son utilisateur : elle n'a pas le même identifiant des deux côtés.
function canon(c: Config, d: Dest | null | undefined): unknown {
  if (!d) return null;
  if (d.t === 'ext') return { t: 'ext', num: DIGITS(d.num ?? '') };
  if (d.t === 'vm') { const v = c.vm.find((x) => x.id === d.id); return v?.kind === 'perso' && v.owners[0] ? { t: 'vm', u: v.owners[0] } : { t: 'vm', id: d.id }; }
  if (d.t === 'raw') return { t: 'raw', label: d.label ?? '' };
  return d.id ? { t: d.t, id: d.id } : { t: d.t };
}

export function flatten(c: Config, devs: Devs = {}): Vue {
  const v: Vue = {};
  const C = (d: Dest | null | undefined) => canon(c, d);
  for (const u of [...c.users, ...c.xu]) {
    if (c.hid.includes(u.key)) continue;
    const o = c.uo[u.key] ?? {}, box = persoOf(c, u.key), p = `u|${u.key}|`;
    Object.assign(v, { [`${p}@`]: true, [`${p}who`]: o.who ?? u.who, [`${p}ext`]: o.ext ?? u.ext, [`${p}fwd`]: C(o.fwd), [`${p}mob`]: normMobile(o.mob) ?? '', [`${p}mail`]: box ? (box.mail ? box.email : '') : null });
    const d = devs[u.key];
    if (d) {
      v[`${p}dev`] = { mac: DIGITS_HEX(d.mac), ...(d.pos ? { pos: d.pos } : {}) };
      if (d.sn) v[`${p}sn`] = d.sn;
      if (d.pos && (d.handset || d.ipui)) v[`${p}dect`] = { handset: d.handset ?? '', ipui: d.ipui ?? '' };
    }
  }
  for (const g of c.grp) Object.assign(v, { [`g|${g.id}|@`]: true, [`g|${g.id}|name`]: g.name, [`g|${g.id}|ext`]: g.ext, [`g|${g.id}|strat`]: g.strat, [`g|${g.id}|ring`]: g.ring, [`g|${g.id}|members`]: g.members, [`g|${g.id}|over`]: C(g.over) });
  for (const q of c.files) Object.assign(v, { [`q|${q.id}|@`]: true, [`q|${q.id}|name`]: q.name, [`q|${q.id}|ext`]: q.ext, [`q|${q.id}|strat`]: q.strat, [`q|${q.id}|max`]: q.max, [`q|${q.id}|pos`]: q.pos, [`q|${q.id}|members`]: q.agents, [`q|${q.id}|over`]: C(q.over) });
  for (const i of c.svi) {
    Object.assign(v, { [`i|${i.id}|@`]: true, [`i|${i.id}|name`]: i.name, [`i|${i.id}|timeout`]: C(i.timeout), [`i|${i.id}|invalid`]: C(i.invalid) });
    for (const k of i.keys) if (k.d) v[`i|${i.id}|k${k.k}`] = C(k.d);
  }
  for (const b of c.vm) if (b.kind === 'grp') Object.assign(v, { [`v|${b.id}|@`]: true, [`v|${b.id}|name`]: b.name, [`v|${b.id}|mail`]: b.mail ? b.email : '' });
  for (const h of c.hor) Object.assign(v, { [`h|${h.id}|@`]: true, [`h|${h.id}|name`]: h.name, [`h|${h.id}|days`]: h.days, [`h|${h.id}|hol`]: [...h.hol].sort(), [`h|${h.id}|exc`]: h.exc.map((x) => ({ d: x.d, mode: x.mode })).sort((a, b) => (a.d < b.d ? -1 : 1)) });
  let plan = false;
  for (const n of c.nums) {
    // Le numéro principal est lu « plan d'appel » même sans horaires : sa vraie destination compte.
    const direct = n.d?.t === 'plan' && n.sch === null;
    if (n.d?.t === 'plan' && !direct) plan = true;
    v[`n|${DIGITS(n.num)}|@`] = true; v[`n|${DIGITS(n.num)}|d`] = C(direct ? c.plan.open : n.d);
  }
  if (plan) Object.assign(v, { 'p|plan|@': true, 'p|plan|open': C(c.plan.open), 'p|plan|closed': C(c.plan.closed), 'p|plan|hor': c.plan.hor });
  return v;
}
const DIGITS_HEX = (m: string) => m.replace(/[^0-9a-f]/gi, '').toLowerCase();

export const entity = (p: string) => p.slice(0, p.lastIndexOf('|'));
const field = (p: string) => p.slice(p.lastIndexOf('|') + 1);
const keysOf = (...l: Vue[]) => [...new Set(l.flatMap((x) => Object.keys(x)))];

export interface Merge { set: Vue; kept: string[] }
// Applique à `ours` ce que `theirs` a changé depuis `base`. Un réglage changé des deux
// côtés garde la valeur de `ours` et ressort dans `kept`. `undefined` = à retirer.
export function merge(base: Vue, ours: Vue, theirs: Vue): Merge {
  const set: Vue = {}, kept: string[] = [], gone = new Set<string>(), stay = new Set<string>();
  const all = keysOf(base, ours, theirs);
  for (const p of all) if (field(p) === '@' && base[p] && !theirs[p] && ours[p]) {
    const e = entity(p), touched = all.some((x) => entity(x) === e && !same(ours[x], base[x]));
    (touched ? stay : gone).add(e);
  }
  for (const p of all) {
    const b = base[p], o = ours[p], t = theirs[p], e = entity(p);
    if (stay.has(e)) { if (field(p) === '@') kept.push(p); continue; }
    if (gone.has(e)) { set[p] = undefined; continue; }
    if (same(b, t) || same(o, t)) continue;
    // Élément retiré de ce côté : on ne le recrée pas pour un seul réglage.
    if (base[`${e}|@`] && !ours[`${e}|@`]) { if (theirs[`${e}|@`]) kept.push(p); continue; }
    if (field(p) === 'members' && Array.isArray(o) && Array.isArray(t)) {
      const was = (b as string[]) ?? [];
      const plus = t.filter((x) => !was.includes(x) && !o.includes(x)), minus = was.filter((x) => !t.includes(x));
      const next = same(o, was) ? t : [...o.filter((x) => !minus.includes(x)), ...plus];
      if (!same(next, o)) set[p] = next;
      continue;
    }
    if (same(o, b)) set[p] = t; else kept.push(p);
  }
  return { set, kept };
}
export function patched(v: Vue, set: Vue): Vue {
  const out = { ...v };
  for (const [p, x] of Object.entries(set)) if (x === undefined) delete out[p]; else out[p] = x;
  return out;
}
// Réglages publiés dans Telora et que Synapse ne connaît pas encore.
export const teloraChanges = (pub: Vue, now: Vue, syn: Vue) => keysOf(pub, now, syn).filter((p) => !same(now[p], pub[p]) && !same(now[p], syn[p]));

// Écrit des réglages dans une configuration (le brouillon). Les téléphones (« dev »)
// n'en font pas partie : ils sont rendus à part.
export function applyVue(cfg: Config, set: Vue): Config {
  const c: Config = JSON.parse(JSON.stringify(cfg));
  const E = Object.entries(set).map(([p, x]) => { const [k, id, f] = p.split('|'); return { k, id, f, x }; });
  for (const { k, id, f, x } of E) {
    if (f !== '@' || !x) continue;
    if (k === 'u') { c.hid = c.hid.filter((h) => h !== id); if (![...c.users, ...c.xu].some((u) => u.key === id)) c.xu.push({ key: id, who: '', ext: '' }); }
    if (k === 'g' && !c.grp.some((y) => y.id === id)) c.grp.push({ id, name: '', ext: '', strat: 'all', ring: 20, members: [], vm: '', moh: '', over: null });
    if (k === 'q' && !c.files.some((y) => y.id === id)) c.files.push({ id, name: '', ext: '', strat: 'long', max: 2, pos: false, moh: '', agents: [], over: null });
    if (k === 'i' && !c.svi.some((y) => y.id === id)) c.svi.push({ id, name: '', ext: '', greet: '', keys: [], timeout: null, invalid: null });
    if (k === 'v' && !c.vm.some((y) => y.id === id)) c.vm.push({ id, name: '', kind: 'grp', ext: '', owners: [], mail: false, email: '', greet: '' });
    if (k === 'h' && !c.hor.some((y) => y.id === id)) c.hor.push({ id, name: '', days: [[], [], [], [], [], [], []], hol: [], exc: [] });
    if (k === 'n' && !c.nums.some((y) => DIGITS(y.num) === id)) c.nums.push({ id: `new-n-syn-${id}`, num: id.length === 10 ? id.replace(/(\d{2})(?=\d)/g, '$1 ') : id, type: 'Ligne directe', d: null });
  }
  const who = (key: string) => c.uo[key]?.who || [...c.users, ...c.xu].find((u) => u.key === key)?.who || '';
  const box = (key: string): Vm => persoOf(c, key) ?? (c.vm.push({ id: `new-v-u-${key}`, name: who(key), kind: 'perso', ext: c.uo[key]?.ext ?? [...c.users, ...c.xu].find((u) => u.key === key)?.ext ?? '', owners: [key], mail: false, email: '', greet: '' }), persoOf(c, key)!);
  const dest = (x: any): Dest | null => (!x ? null : x.t === 'vm' && x.u ? { t: 'vm', id: box(x.u).id } : x.t === 'ext' ? { t: 'ext', num: x.num.length === 10 ? x.num.replace(/(\d{2})(?=\d)/g, '$1 ') : x.num } : { ...x });
  // Noms et numéros d'abord : une boîte créée en route les reprend.
  const rank = (f: string) => (f === 'who' || f === 'ext' ? 0 : 1);
  for (const { k, id, f, x } of E.sort((a, b) => rank(a.f) - rank(b.f))) {
    if (f === '@') continue;
    const v = x as any;
    if (k === 'u' && x !== undefined) {
      const add = c.xu.find((u) => u.key === id);
      if (f === 'who' || f === 'ext') {
        if (add) add[f] = v; else c.uo[id] = { ...c.uo[id], [f]: v };
        const b = persoOf(c, id); if (b) b[f === 'who' ? 'name' : 'ext'] = v;
      }
      if (f === 'fwd') c.uo[id] = { ...c.uo[id], fwd: dest(v) };
      if (f === 'mob') c.uo[id] = { ...c.uo[id], mob: v };
      if (f === 'mail') { if (v === null) c.vm = c.vm.filter((b) => !(b.kind === 'perso' && b.owners[0] === id)); else Object.assign(box(id), { mail: !!v, email: v }); }
    }
    const g = k === 'g' ? c.grp.find((y) => y.id === id) : null; if (g && x !== undefined) (g as any)[f] = f === 'over' ? dest(v) : v;
    const q = k === 'q' ? c.files.find((y) => y.id === id) : null; if (q && x !== undefined) (q as any)[f === 'members' ? 'agents' : f] = f === 'over' ? dest(v) : v;
    const i = k === 'i' ? c.svi.find((y) => y.id === id) : null;
    if (i) {
      if (f[0] === 'k') { i.keys = i.keys.filter((y) => y.k !== f.slice(1)); if (v) i.keys.push({ k: f.slice(1), d: dest(v) }); i.keys.sort((a, b) => (a.k < b.k ? -1 : 1)); }
      else if (x !== undefined) (i as any)[f] = f === 'name' ? v : dest(v);
    }
    const b = k === 'v' ? c.vm.find((y) => y.id === id) : null; if (b && x !== undefined) { if (f === 'mail') { b.mail = !!v; b.email = v; } else b.name = v; }
    const h = k === 'h' ? c.hor.find((y) => y.id === id) : null;
    if (h && x !== undefined) (h as any)[f] = f === 'exc' ? (v as { d: string; mode: 'closed' | 'am' }[]).map((e) => h.exc.find((y) => y.d === e.d && y.mode === e.mode) ?? { id: `x${e.d}`, d: e.d, l: 'Fermeture exceptionnelle', mode: e.mode }) : v;
    if (k === 'n' && f === 'd') { const y = c.nums.find((z) => DIGITS(z.num) === id); if (y && x !== undefined) { y.d = dest(v); delete y.sch; } }
    if (k === 'p' && x !== undefined) (c.plan as any)[f] = f === 'hor' ? v : dest(v);
  }
  const gone = new Set(E.filter((e) => e.f === '@' && !e.x).map((e) => `${e.k}|${e.id}`));
  if (gone.size) {
    const has = (k: string, id: string) => gone.has(`${k}|${id}`);
    for (const u of c.users) if (has('u', u.key) && !c.hid.includes(u.key)) c.hid.push(u.key);
    c.xu = c.xu.filter((u) => !has('u', u.key));
    c.vm = c.vm.filter((v) => !has('v', v.id) && !(v.kind === 'perso' && has('u', v.owners[0])));
    c.grp = c.grp.filter((g) => !has('g', g.id)); c.files = c.files.filter((q) => !has('q', q.id)); c.svi = c.svi.filter((i) => !has('i', i.id));
    c.nums = c.nums.filter((n) => !has('n', DIGITS(n.num)));
    c.hor = c.hor.filter((h) => !has('h', h.id));
    if (!c.hor.length) c.hor = cfg.hor.slice(0, 1);
    if (!c.hor.some((h: Hor) => h.id === c.plan.hor)) c.plan.hor = c.hor[0]?.id ?? '';
    // Plus rien ne vise un élément retiré.
    const KIND: Record<string, string> = { user: 'u', grp: 'g', files: 'q', svi: 'i' };
    const left = new Set(c.vm.map((v) => v.id));
    const ok = (d: Dest | null | undefined) => (!d ? null : (KIND[d.t] && has(KIND[d.t], d.id!)) || (d.t === 'vm' && !left.has(d.id!)) ? null : d);
    for (const g of c.grp) { g.members = g.members.filter((u) => !has('u', u)); g.over = ok(g.over); }
    for (const q of c.files) { q.agents = q.agents.filter((u) => !has('u', u)); q.over = ok(q.over); }
    for (const i of c.svi) { i.keys = i.keys.filter((k) => !k.d || ok(k.d)); i.timeout = ok(i.timeout); i.invalid = ok(i.invalid); }
    for (const n of c.nums) n.d = ok(n.d);
    for (const [k, o] of Object.entries(c.uo)) { if (has('u', k)) delete c.uo[k]; else if (o.fwd) o.fwd = ok(o.fwd); }
    c.plan.open = ok(c.plan.open); c.plan.closed = ok(c.plan.closed);
  }
  return c;
}

// ---------- pour l'écran ----------
const FIELD: Record<string, string> = { who: 'nom', name: 'nom', ext: 'numéro interne', fwd: 'renvoi si pas de réponse', mob: 'mobile', mail: 'messagerie', dev: 'téléphone', sn: 'numéro de série du téléphone', dect: 'combiné', strat: 'façon de sonner', ring: 'durée de sonnerie', members: 'membres', over: 'si personne ne répond', max: 'attente maximum', pos: 'annonce de la position', timeout: 'rien tapé', invalid: 'touche invalide', days: 'semaine', hol: 'jours fériés', exc: 'fermetures', d: 'destination', open: 'ouvert', closed: 'fermé', hor: 'horaires suivis' };
const KINDL: Record<string, string> = { u: 'Poste', g: 'Groupe', q: 'File', i: 'SVI', v: 'Messagerie', h: 'Horaires', n: 'Numéro', p: 'Plan d’appel' };
export function label(p: string, ...vues: Vue[]): string {
  const [k, id, f] = p.split('|');
  const name = k === 'n' ? id.replace(/(\d{2})(?=\d)/g, '$1 ') : k === 'p' ? '' : String(vues.map((v) => v[`${k}|${id}|${k === 'u' ? 'who' : 'name'}`]).find(Boolean) ?? '');
  const head = `${KINDL[k]}${name ? ` ${name}` : ''}`;
  return f === '@' ? head : `${head} : ${f[0] === 'k' ? `touche ${f.slice(1)}` : FIELD[f] ?? f}`;
}
// Un élément créé ou retiré se dit en une ligne, pas réglage par réglage.
export function labels(paths: string[], before: Vue, after: Vue): string[] {
  const whole = new Set(paths.filter((p) => field(p) === '@').map(entity));
  return [...new Set(paths.filter((p) => field(p) === '@' || !whole.has(entity(p))).map((p) => (field(p) === '@' ? `${label(p, after, before)} : ${after[p] ? 'ajouté' : 'retiré'}` : label(p, after, before))))];
}
export { stable };

// Telora ne voit pas toujours un téléphone (pas encore créé, retiré, série inconnue) :
// son absence n'est jamais un changement à reporter dans Synapse.
export const PHONE = /^u\|.*\|(dev|sn|dect)$/;
export function withPhonesOf(now: Vue, known: Vue): Vue {
  const out = { ...now };
  for (const [p, x] of Object.entries(known)) if (PHONE.test(p) && out[p] === undefined && now[`${entity(p)}|@`]) out[p] = x;
  return out;
}
