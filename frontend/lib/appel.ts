// Chemin d'un appel, comme Wazo le suit vraiment (wazo-asterisk-config et
// wazo-agid, voir docs/diagnostic-appels.md). Un seul calcul pour trois usages :
// « Pourquoi ça ne sonne pas ? » (configuration publiée et état en direct),
// la vue « Simuler » (brouillon) et l'avant / après de la publication.
// Fichier sans dépendance : il est testé seul par `npm test`.

export type Dest = { t: string; id?: string; num?: string; label?: string } | null;
type Sch = { hor: string; closed: Dest } | null;
interface Num { id: string; num: string; type: string; d: Dest; sch?: Sch }
interface Wz { open: boolean; l: string; from: string; to: string; wd: number[]; md: number[]; m: number[]; d?: Dest }
interface Hor { id: string; name: string; days: number[][][]; hol: string[]; exc: { d: string; l: string; mode: string }[]; wz?: Wz[] }
export interface Config {
  grp: any[]; files: any[]; svi: any[]; vm: any[]; snd: any[]; nums: Num[]; hor: Hor[];
  plan: { open: Dest; closed: Dest; hor: string };
  users: { key: string; who: string; ext: string }[]; xu?: { key: string; who: string; ext: string }[];
  uo: Record<string, { who?: string; ext?: string; fwd?: Dest }>; hid?: string[];
}
// État en direct, tel que le donne GET ops/diag/live.
export interface LiveFwd { l: string; dest: Dest; warn: string | null }
export interface LiveUser { st: 'ok' | 'off' | 'fail' | 'none' | 'inconnu'; detail: string; dnd: boolean; unc: LiveFwd | null; rna: LiveFwd | null; fail: Dest }
export interface Live {
  users: Record<string, LiveUser>;
  trunk: { s: 'ok' | 'warn' | 'bad' | 'unknown'; l: string; d: string };
  out: { ok: boolean; msg: string | null };
  closure: { untilLabel: string; dest: Dest } | null;
}

// Réponse du serveur, rattachée aux clés de la configuration (l'identifiant Wazo, sinon le numéro interne).
export interface LiveRaw { users: (LiveUser & { uuid: string; ext: string })[]; trunk: Live['trunk']; out: Live['out'] }
export function toLive(C: Config, r: LiveRaw, closure: { untilLabel?: string; dest?: Dest } | null): Live {
  const keys = new Map(r.users.map((u) => [u.uuid, C.users.find((x) => x.key === u.uuid)?.key ?? C.users.find((x) => x.ext === u.ext)?.key ?? u.uuid]));
  const D = (d: Dest): Dest => (d?.t === 'user' && d.id ? { ...d, id: keys.get(d.id) ?? d.id } : d);
  const F = (f: LiveFwd | null) => (f ? { ...f, dest: D(f.dest) } : null);
  return { users: Object.fromEntries(r.users.map((u) => [keys.get(u.uuid)!, { ...u, unc: F(u.unc), rna: F(u.rna), fail: D(u.fail) }])), trunk: r.trunk, out: r.out,
    closure: closure ? { untilLabel: closure.untilLabel ?? '', dest: closure.dest ?? null } : null };
}

// ===== Dates =====
export interface Moment { date: string; dd: string; mo: number; md: number; wd: number; min: number }
const pad = (n: number) => String(n).padStart(2, '0');
export const DAYL = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const DAYS = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export function moment(date: string, time: string): Moment {
  const [y, mo, md] = date.split('-').map(Number), [h, m] = (time || '10:00').split(':').map(Number);
  return { date, dd: `${pad(md)}/${pad(mo)}`, mo, md, wd: (new Date(Date.UTC(y, mo - 1, md)).getUTCDay() + 6) % 7, min: (h || 0) * 60 + (m || 0) };
}
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const timeOf = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
export const hourL = (min: number) => `${Math.floor(min / 60)} h${min % 60 ? ` ${pad(min % 60)}` : ''}`;
export const dateL = (date: string) => { const a = moment(date, '00:00'); return `${DAYL[a.wd]} ${a.md === 1 ? '1er' : a.md} ${MONTHS[a.mo - 1]}`; };
// Heure du client : Wazo applique les horaires en heure de Paris, quel que soit le poste du technicien.
export function nowParis(d = new Date()): Moment {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return moment(`${p.year}-${p.month}-${p.day}`, `${p.hour}:${p.minute}`);
}

// ===== Horaires =====
// Wazo lit d'abord les périodes fermées, puis les ouvertes ; sinon c'est fermé.
// L'heure de fin compte encore comme ouverte (12:30 est ouvert pour 9:00-12:30).
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
const inWz = (p: Wz, a: Moment) => p.wd.includes(a.wd + 1) && p.md.includes(a.md) && p.m.includes(a.mo) && a.min >= toMin(p.from) && a.min <= toMin(p.to);
export interface Opening { open: boolean; why: string; dest: Dest | undefined }
export function openingAt(h: Hor, a: Moment): Opening {
  if (h.hol.includes(a.dd)) return { open: false, why: 'jour férié', dest: undefined };
  const x = h.exc.find((e) => e.d === a.dd && (e.mode !== 'am' || a.min >= 720));
  if (x) return { open: false, why: x.l, dest: undefined };
  const c = (h.wz ?? []).find((p) => !p.open && inWz(p, a));
  if (c) return { open: false, why: `période Wazo ${c.l}`, dest: c.d };
  if ((h.days[a.wd] ?? []).some((b) => a.min >= Math.round(b[0] * 60) && a.min <= Math.round(b[1] * 60))) return { open: true, why: '', dest: undefined };
  if ((h.wz ?? []).some((p) => p.open && inWz(p, a))) return { open: true, why: 'période Wazo', dest: undefined };
  return { open: false, why: (h.days[a.wd] ?? []).length ? 'hors des heures' : `fermé le ${DAYL[a.wd]}`, dest: undefined };
}
// Prochaine ouverture, cherchée sur quinze jours.
export function nextOpen(h: Hor, a: Moment): string | null {
  for (let i = 0; i < 15; i++) {
    const date = addDays(a.date, i);
    const starts = [...(h.days[moment(date, '00:00').wd] ?? []).map((b) => Math.round(b[0] * 60)), ...(h.wz ?? []).filter((p) => p.open).map((p) => toMin(p.from))].sort((x, y) => x - y);
    for (const s of starts) if ((i > 0 || s > a.min) && openingAt(h, { ...moment(date, timeOf(s)) }).open) return `${i === 0 ? 'aujourd’hui' : i === 1 ? 'demain' : i < 7 ? DAYL[moment(date, '00:00').wd] : dateL(date)} à ${hourL(s)}`;
  }
  return null;
}

// ===== Lecture de la configuration =====
const same = (a: unknown, b: unknown) => stable(a) === stable(b);
const stable = (x: unknown): string => JSON.stringify(x ?? null, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
const digits = (s: string) => String(s ?? '').replace(/\D/g, '');
export function userOf(C: Config, k?: string) {
  if (!k || (C.hid ?? []).includes(k)) return null;
  const u = C.users.find((x) => x.key === k) ?? (C.xu ?? []).find((x) => x.key === k); if (!u) return null;
  const o = C.uo[k] ?? {}; return { key: k, who: o.who ?? u.who, ext: o.ext ?? u.ext, fwd: o.fwd ?? null };
}
const allUsers = (C: Config) => [...C.users, ...(C.xu ?? [])].map((u) => userOf(C, u.key)).filter((u) => !!u);
const boxOf = (C: Config, k: string) => C.vm.find((v) => v.kind === 'perso' && (v.owners ?? [])[0] === k) ?? null;
const item = (C: Config, t: string, id?: string) => ((C as any)[t] as any[] | undefined)?.find((x) => x.id === id) ?? null;
// Un numéro interne composé (renvoi vers « 101 ») retombe sur la personne, le groupe ou la file.
function internal(C: Config, num: string): Dest {
  const n = digits(num); if (!n || n.length > 6) return null;
  const u = allUsers(C).find((x) => digits(x!.ext) === n); if (u) return { t: 'user', id: u.key };
  for (const t of ['grp', 'files']) { const x = ((C as any)[t] as any[]).find((y) => digits(y.ext) === n); if (x) return { t, id: x.id }; }
  return null;
}
// Horaire réellement appliqué à un numéro. `sch` vient de Wazo : la publication ne
// le touche que si la destination du numéro (ou le plan qu'il suit) change.
function schOf(C: Config, n: Num, pub: Config | null): Sch {
  const plan = n.d?.t === 'plan', mine: Sch = plan ? { hor: C.plan.hor, closed: C.plan.closed } : null;
  const o = pub ? pub.nums.find((x) => x.id === n.id) : n;
  if (!o || o.sch === undefined) return mine;
  if (pub && (!same(o.d, n.d) || (plan && (!same(pub.plan.open, C.plan.open) || pub.plan.hor !== C.plan.hor)))) return mine;
  return o.sch ? { hor: o.sch.hor, closed: o.sch.hor === C.plan.hor ? C.plan.closed : o.sch.closed } : null;
}

// ===== Parcours =====
export type Tone = 'ok' | 'info' | 'warn' | 'bad';
export interface Fix { tab: string; id?: string; l: string }
export interface Step { node: string; l: string; s: Tone; sub?: string[]; end?: boolean; loop?: boolean; dead?: boolean; ring?: string[]; fix?: Fix }
export interface Walk { steps: Step[]; nodes: string[]; edges: string[]; short: string[]; sig: string; rings: string[]; wants: string | null }
export interface Opt { keys?: string; answer?: boolean; live?: Live | null; pub?: Config | null }

const STATE: Record<string, string> = { off: 'téléphone hors ligne', fail: 'téléphone pas encore provisionné', none: 'aucun téléphone' };
// Pourquoi le téléphone d'une personne ne peut pas sonner (null : il peut).
export function blockOf(live: Live | null | undefined, k: string): string | null {
  const u = live?.users[k]; if (!u) return null;
  return u.dnd ? 'Ne pas déranger' : STATE[u.st] ?? null;
}

class Path {
  steps: Step[] = []; nodes: string[] = []; edges: string[] = []; short: string[] = []; sig: string[] = []; rings: string[] = [];
  wants: string | null = null; pass = new Map<string, number>(); ki = 0; box: any = null; back = true;
  C: Config; o: Opt; keys: string[];
  constructor(C: Config, o: Opt) { this.C = C; this.o = o; this.keys = (o.keys ?? '').replace(/[^0-9*#]/g, '').split('').filter(Boolean); }
  add(s: Step) { this.steps.push(s); if (s.node && this.nodes[this.nodes.length - 1] !== s.node) this.nodes.push(s.node); }
  edge(node: string, out: string) { this.edges.push(`${node}::${out}`); }
  mark(short: string, sig: string) { this.short.push(short); this.sig.push(sig); }
  done(): Walk { return { steps: this.steps, nodes: this.nodes, edges: this.edges, short: this.short, sig: this.sig.join('>'), rings: [...new Set(this.rings)], wants: this.wants }; }

  // Plus de destination : Wazo revient à la messagerie de la première personne appelée, sinon raccroche.
  dead(node: string, l: string, fix?: Fix) {
    if (this.box && this.back) { this.vm(this.box); return; }
    this.add({ node, l, s: 'bad', end: true, dead: true, fix }); this.mark('l’appel se termine', 'fin');
  }
  vm(v: any) { this.add({ node: `vm:${v.id}`, l: `Message dans « ${v.name} »`, s: 'info', end: true }); this.mark(/^messagerie/i.test(v.name) ? v.name : `Messagerie ${v.name}`, `vm:${v.id}`); }

  go(d: Dest, from: string, out: string, ref = ''): void {
    if (!d) return this.dead(from, 'Aucune suite : l’appel se termine');
    const live = this.o.live;
    if (d.t === 'ext') {
      const int = internal(this.C, d.num ?? '');
      if (int) { this.back = false; return this.go(int, from, out, ref); }
      this.edge(from, out);
      const ko = live && !live.out.ok ? live.out.msg ?? 'sortie coupée' : live?.trunk.s === 'bad' ? live.trunk.l : null;
      this.add({ node: `ext:${d.num ?? ''}`, l: `Transfert vers le ${d.num || 'numéro à saisir'}`, s: ko || !d.num ? 'bad' : 'info', sub: ko ? [ko] : undefined, end: true, dead: !d.num });
      return this.mark(d.num || 'numéro à saisir', `ext:${digits(d.num ?? '')}`);
    }
    const node = d.id ? `${d.t}:${d.id}` : d.t === 'raw' ? `raw:${d.label ?? ''}` : d.t;
    this.edge(from, out);
    const c = (this.pass.get(node) ?? 0) + 1; this.pass.set(node, c);
    if (c > 2) { this.add({ node, l: 'L’appel tourne en boucle : il faut une issue', s: 'bad', end: true, loop: true }); return this.mark('boucle', 'boucle'); }
    switch (d.t) {
      case 'user': return this.user(d.id!, node, ref);
      case 'grp': case 'files': return this.team(d.t, d.id!, node);
      case 'svi': return this.svi(d.id!, node);
      case 'vm': { const v = item(this.C, 'vm', d.id); return v ? this.vm(v) : this.dead(node, 'La boîte vocale n’existe plus'); }
      case 'snd': { const x = item(this.C, 'snd', d.id); if (!x) return this.dead(node, 'L’annonce n’existe plus'); this.add({ node, l: `Annonce « ${x.name} », puis fin`, s: 'info', end: true }); return this.mark(`annonce ${x.name}`, node); }
      case 'hang': this.add({ node, l: 'L’appel est raccroché', s: 'info', end: true }); return this.mark('raccroché', 'hang');
      case 'dir': this.add({ node, l: 'Annuaire vocal : l’appelant dit un nom', s: 'info', end: true }); return this.mark('annuaire vocal', 'dir');
      default: this.add({ node, l: d.label || 'Destination réglée dans Wazo', s: 'info', end: true }); return this.mark(d.label || 'réglage Wazo', node);
    }
  }

  user(k: string, node: string, ref: string) {
    const u = userOf(this.C, k); if (!u) return this.dead(node, 'L’utilisateur n’existe plus');
    const lu = this.o.live?.users[k];
    if (!this.box && ref !== 'files') this.box = boxOf(this.C, k);
    const next = (d: Dest, l: string, sub?: string) => {
      if (d) return this.go(d, node, 'fwd');
      if (this.box) { this.edge(node, 'fwd'); return this.vm(this.box); }
      this.add({ node, l, s: 'bad', sub: sub ? [sub] : undefined, end: true, dead: true }); this.mark('l’appel se termine', 'fin');
    };
    const noFwd = 'Ni renvoi ni messagerie : l’appel se termine';
    if (lu?.dnd) { this.add({ node, l: `${u.who} est en Ne pas déranger`, s: 'bad', fix: { tab: 'pres', id: u.ext, l: 'Voir sa présence' } }); return next(null, noFwd); }
    if (lu?.unc) {
      this.add({ node, l: `${u.who} : renvoi immédiat vers ${lu.unc.l}`, s: 'warn', sub: lu.unc.warn ? [lu.unc.warn] : undefined, fix: { tab: 'pres', id: u.ext, l: 'Voir ses renvois' } });
      if (!lu.unc.dest) { this.add({ node, l: `L’appel part vers ${lu.unc.l}`, s: 'info', end: true }); return; }
      return this.go(lu.unc.dest, node, 'fwd');
    }
    const ko = lu ? STATE[lu.st] : undefined;
    if (ko) {
      this.add({ node, l: `${u.who} : ${ko}`, s: 'bad', fix: { tab: 'postes', id: u.ext, l: 'Voir le poste' } });
      // Hors ligne, Wazo n'applique pas le renvoi « sans réponse » : seulement son repli « injoignable ».
      return next(lu!.fail, noFwd, lu!.rna || u.fwd ? 'Le renvoi « sans réponse » ne joue pas quand le téléphone est hors ligne' : undefined);
    }
    this.rings.push(k); this.mark(u.who, node);
    if (this.o.answer) return this.add({ node, l: `${u.who} décroche`, s: 'ok', end: true, ring: [k] });
    this.add({ node, l: this.o.live ? `Ça sonne chez ${u.who}` : `${u.who} ne répond pas`, s: this.o.live ? 'ok' : 'info', ring: [k] });
    if (lu?.rna) {
      this.add({ node, l: `Sans réponse : renvoi vers ${lu.rna.l}`, s: lu.rna.warn ? 'warn' : 'info', sub: lu.rna.warn ? [lu.rna.warn] : undefined });
      if (lu.rna.dest) return this.go(lu.rna.dest, node, 'fwd');
      this.steps[this.steps.length - 1].end = true; return;
    }
    return next(u.fwd, noFwd);
  }

  team(t: 'grp' | 'files', id: string, node: string) {
    const x = item(this.C, t, id), grp = t === 'grp', live = this.o.live;
    if (!x) return this.dead(node, grp ? 'Le groupe n’existe plus' : 'La file n’existe plus');
    const who = (grp ? x.members : x.agents).map((k: string) => userOf(this.C, k)).filter(Boolean) as { key: string; who: string }[];
    const label = `${grp ? 'Groupe' : 'File'} ${x.name}`, fix: Fix = { tab: t, id, l: grp ? 'Voir le groupe' : 'Voir la file' };
    // Un renvoi immédiat ne joue pas ici : Wazo sonne directement les lignes des membres.
    const ko = who.map((u) => [u, blockOf(live, u.key)] as const).filter(([, b]) => b);
    const ring = who.filter((u) => !ko.some(([y]) => y.key === u.key));
    this.mark(who.length ? `${grp ? 'Groupe' : 'File'} ${x.name} (${who.map((u) => u.who).join(', ')})` : `${grp ? 'Groupe' : 'File'} ${x.name} (vide)`, `${node}(${x.strat},${x.ring ?? x.max},${who.map((u) => u.key).join(',')})`);
    const sub = ko.map(([u, b]) => `${u.who} : ${b}`);
    if (!who.length) this.add({ node, l: `${label} : aucun ${grp ? 'membre' : 'agent'}`, s: 'bad', fix });
    else if (!ring.length) this.add({ node, l: `${label} : aucun téléphone ne peut sonner`, s: 'bad', sub, fix });
    else {
      this.rings.push(...ring.map((u) => u.key));
      if (this.o.answer) return this.add({ node, l: `${label} : ${ring.length === 1 ? ring[0].who : 'quelqu’un'} décroche`, s: 'ok', end: true, ring: ring.map((u) => u.key) });
      this.add({ node, l: live ? `${label} : ça sonne chez ${ring.map((u) => u.who).join(', ')}` : `${label} : personne ne répond`, s: !live ? 'info' : ko.length ? 'warn' : 'ok', sub: sub.length ? sub : undefined, ring: ring.map((u) => u.key) });
    }
    if (!x.over) return this.dead(node, `Si personne ne ${grp ? 'répond' : 'prend'} : rien de prévu, l’appel se termine`, fix);
    return this.go(x.over, node, 'over', t);
  }

  svi(id: string, node: string) {
    const x = item(this.C, 'svi', id); if (!x) return this.dead(node, 'Le SVI n’existe plus');
    const k = this.keys[this.ki++], hit = k ? x.keys.find((y: any) => y.k === k && y.d) : null;
    if (!k && !this.wants) this.wants = id;
    this.add({ node, l: `SVI ${x.name} : ${!k ? 'rien n’est tapé' : hit ? `touche ${k}` : `touche ${k} sans suite, trois fois`}`, s: k && !hit ? 'warn' : 'info' });
    this.mark(`SVI ${x.name}`, node);
    const d = !k ? x.timeout : hit ? hit.d : x.invalid;
    if (!d) return this.dead(node, 'Le menu est rejoué, puis l’appel se termine', { tab: 'svi', id, l: 'Voir le SVI' });
    return this.go(d, node, !k ? 'timeout' : hit ? `k:${k}` : 'invalid');
  }
}

// Où un numéro envoie l'appel à ce moment-là, horaires compris.
export function entryOf(C: Config, n: Num, a: Moment, pub: Config | null = null, live: Live | null = null): { d: Dest; plan: boolean; h: Hor | null; o: Opening | null; closed: boolean } {
  const plan = n.d?.t === 'plan', dest = plan ? C.plan.open : n.d, sch = schOf(C, n, pub), h = sch ? C.hor.find((x) => x.id === sch.hor) ?? null : null;
  if (!sch || !h) return { d: dest, plan, h: null, o: null, closed: false };
  if (live?.closure && sch.hor === C.plan.hor) return { d: live.closure.dest ?? sch.closed, plan, h, closed: true, o: { open: false, why: `fermeture exceptionnelle, ${live.closure.untilLabel}`, dest: undefined } };
  const o = openingAt(h, a);
  return { d: o.open ? dest : o.dest !== undefined ? o.dest : sch.closed, plan, h, o, closed: !o.open };
}

// Suit un appel : `n:<id>` depuis l'extérieur, `user:<clé>` depuis un poste du client.
export function walk(C: Config, start: string, a: Moment, o: Opt = {}): Walk {
  const p = new Path(C, o), live = o.live ?? null;
  if (start.startsWith('user:')) { p.go({ t: 'user', id: start.slice(5) }, '', ''); p.edges.shift(); return p.done(); }
  const n = C.nums.find((x) => `n:${x.id}` === start);
  if (!n) return p.done();
  p.add({ node: start, l: `Appel sur le ${n.num}`, s: 'info' });
  if (live && live.trunk.s !== 'ok') p.add({ node: start, l: live.trunk.l, s: live.trunk.s === 'unknown' ? 'info' : live.trunk.s, sub: live.trunk.d ? [live.trunk.d] : undefined, fix: { tab: 'trunks', l: 'Voir le trunk' } });
  if (!n.d) { p.add({ node: start, l: 'Le numéro ne mène nulle part', s: 'bad', end: true, dead: true, fix: { tab: 'nums', id: n.id, l: 'Voir le numéro' } }); p.mark('nulle part', 'fin'); return p.done(); }
  const e = entryOf(C, n, a, o.pub, live);
  let node = start, out = 'd';
  if (e.plan) { p.edge(start, 'd'); node = 'plan'; out = e.closed ? 'closed' : 'open'; }
  if (e.h && e.o) {
    const again = e.closed && !(live?.closure && e.h.id === C.plan.hor) ? nextOpen(e.h, a) : null;
    p.add({ node, l: `Horaires « ${e.h.name} » : ${e.closed ? 'fermé' : 'ouvert'}${e.o.why ? ` (${e.o.why})` : ''}`, s: e.closed && live ? 'warn' : 'info', sub: again ? [`Rouvre ${again}`] : undefined, fix: e.closed ? { tab: 'hor', l: 'Voir les horaires' } : undefined });
  }
  p.go(e.d, node, out);
  return p.done();
}

// Toutes les suites possibles d'un SVI : une par touche, plus « rien n'est tapé ».
export function branches(C: Config, start: string, a: Moment, o: Opt = {}, first?: Dest): { keys: string; w: Walk }[] {
  const run = (keys: string) => { if (first === undefined) return walk(C, start, a, { ...o, keys }); const p = new Path(C, { ...o, keys }); p.go(first, start, 'd'); return p.done(); };
  const out: { keys: string; w: Walk }[] = [], todo = [''];
  while (todo.length && out.length < 80) {
    const keys = todo.shift()!, w = run(keys); out.push({ keys, w });
    if (w.wants && keys.length < 3) for (const k of item(C, 'svi', w.wants)?.keys ?? []) if (k.d) todo.push(keys + k.k);
  }
  return out;
}
export const keysL = (keys: string) => (keys ? `touche ${keys.split('').join(' puis ')}` : '');

// ===== Diagnostic =====
export interface Verdict { s: 'ok' | 'warn' | 'bad'; l: string }
const names = (C: Config, ks: string[]) => { const l = ks.map((k) => userOf(C, k)?.who ?? '').filter(Boolean); return l.length > 3 ? `${l.slice(0, 3).join(', ')} et ${l.length - 3} autre${l.length > 4 ? 's' : ''}` : l.join(', '); };
export function verdict(C: Config, w: Walk): Verdict {
  const trunk = w.steps.find((s) => s.fix?.tab === 'trunks' && s.s === 'bad');
  if (trunk) return { s: 'bad', l: trunk.l };
  if (w.rings.length) {
    const i = w.steps.findIndex((s) => s.ring?.length), before = w.steps.slice(0, i).find((s) => s.s === 'bad' || s.s === 'warn'), part = w.steps[i].s === 'warn';
    return { s: before || part ? 'warn' : 'ok', l: `Ça sonne chez ${names(C, w.rings)}${before && before.fix?.tab !== 'trunks' ? `, mais pas directement` : ''}` };
  }
  const why = w.steps.find((s) => s.s === 'bad' && !s.end) ?? w.steps.find((s) => s.s === 'warn' && s.fix?.tab !== 'trunks') ?? w.steps.find((s) => s.s === 'bad');
  const end = w.steps[w.steps.length - 1];
  return { s: 'bad', l: why ? `Ça ne sonne pas. ${why.l}` : `Ça ne sonne pas. ${end?.l ?? ''}` };
}
// Ce qu'un vrai appel lancé maintenant va toucher : question posée avant l'essai de route.
export function routeAsk(C: Config, id: string, a: Moment, live: Live | null): string {
  const all = branches(C, `n:${id}`, a, { live }), steps = all.flatMap((b) => b.w.steps);
  const rings = [...new Set(all.flatMap((b) => b.w.rings))].map((k) => userOf(C, k)?.who ?? '').filter(Boolean);
  const out = [...new Set(steps.filter((s) => s.node.startsWith('ext:') && s.node.length > 4).map((s) => s.node.slice(4)))];
  const vms = [...new Set(steps.filter((s) => s.node.startsWith('vm:')).map((s) => item(C, 'vm', s.node.slice(3))?.name ?? '').filter(Boolean))];
  return [
    rings.length ? `${rings.length > 1 ? 'Ces téléphones peuvent' : 'Ce téléphone peut'} vraiment sonner : ${rings.slice(0, 8).join(', ')}${rings.length > 8 ? ` et ${rings.length - 8} de plus` : ''}.` : 'Aucun téléphone ne devrait sonner en ce moment.',
    out.length ? `L’appel peut aussi partir vers ${out.join(', ')}, et être facturé.` : '',
    vms.length ? `Un message vide peut rester dans « ${vms.join(' », « ')} » : arrête l’appel avant.` : '',
  ].filter(Boolean).join(' ');
}
// Numéros qui peuvent mener à une personne, avec ce qui se passe maintenant.
export interface Via { id: string; num: string; s: 'ok' | 'warn' | 'bad'; l: string }
export function numbersOf(C: Config, k: string, a: Moment, live: Live | null): Via[] {
  const seen = new Set<string>();
  const reaches = (d: Dest): boolean => {
    if (!d) return false;
    if (d.t === 'ext') { const i = internal(C, d.num ?? ''); return i ? reaches(i) : false; }
    if (d.t === 'user' && d.id === k) return true;
    const key = `${d.t}:${d.id ?? ''}`; if (seen.has(key)) return false; seen.add(key);
    if (d.t === 'plan') return reaches(C.plan.open) || reaches(C.plan.closed);
    if (d.t === 'user') return reaches(userOf(C, d.id)?.fwd ?? null);
    const x = item(C, d.t, d.id); if (!x) return false;
    if (d.t === 'grp') return x.members.includes(k) || reaches(x.over);
    if (d.t === 'files') return x.agents.includes(k) || reaches(x.over);
    if (d.t === 'svi') return x.keys.some((y: any) => reaches(y.d)) || reaches(x.timeout) || reaches(x.invalid);
    return false;
  };
  return C.nums.filter((n) => { seen.clear(); return reaches(n.d) || reaches(n.sch?.closed ?? null); }).map((n) => {
    const at = (l: Live | null) => branches(C, `n:${n.id}`, a, { live: l }).find((b) => b.w.rings.includes(k));
    const hit = at(live), base = { id: n.id, num: n.num };
    if (live?.trunk.s === 'bad') return { ...base, s: 'bad', l: live.trunk.l } as Via;
    const cond = (b: { keys: string; w: Walk }) => { const i = b.w.steps.findIndex((s) => s.ring?.includes(k)); const prev = b.w.steps.slice(0, i).some((s) => s.ring?.length); return [keysL(b.keys), prev ? 'si personne ne répond avant' : ''].filter(Boolean).join(', '); };
    if (hit) { const c = cond(hit); return { ...base, s: 'ok', l: c ? `Sonne : ${c}` : 'Sonne' } as Via; }
    const own = blockOf(live, k), would = at(live ? { ...live, users: {} } : null);
    if (would && own) return { ...base, s: 'bad', l: `Ne sonne pas : ${own}` } as Via;
    if (would && live?.users[k]?.unc) return { ...base, s: 'warn', l: `Renvoyé vers ${live.users[k].unc!.l}` } as Via;
    const e = entryOf(C, n, a, null, live);
    return { ...base, s: 'warn', l: e.closed ? `Fermé (${e.o?.why})` : 'L’appel va ailleurs avant' } as Via;
  });
}

// ===== Avant / après =====
export interface Impact { nums: string[]; when: string; keys: string; before: string[]; after: string[] }
interface Slot { date: string; from: number; to: number; special: string | null }
const special = (h: Hor, dd: string) => h.hol.includes(dd) || h.exc.some((e) => e.d === dd);
const seasonal = (h: Hor) => (h.wz ?? []).filter((p) => p.md.length < 31 || p.m.length < 12);

// Moments à comparer : chaque jour ordinaire de la semaine découpé aux heures où
// l'un des deux horaires change, puis les dates particulières des douze mois à venir.
function slots(hs: Hor[], today: string): Slot[] {
  const cuts = new Set<number>([0]);
  const days: { date: string; special: string | null }[] = [];
  const year = Array.from({ length: 366 }, (_, i) => moment(addDays(today, i), '00:00'));
  const odd = (a: Moment) => hs.some((h) => special(h, a.dd) || seasonal(h).some((p) => p.md.includes(a.md) && p.m.includes(a.mo) && p.wd.includes(a.wd + 1)));
  for (let wd = 0; wd < 7; wd++) { const a = year.find((x) => x.wd === wd && !odd(x)) ?? year.find((x) => x.wd === wd)!; days.push({ date: a.date, special: null }); }
  const seen = new Set<string>();
  for (const a of year) {
    if (hs.some((h) => special(h, a.dd))) { if (!seen.has(a.dd)) { seen.add(a.dd); days.push({ date: a.date, special: a.dd }); } continue; }
    for (const h of hs) for (const p of seasonal(h)) if (p.md.includes(a.md) && p.m.includes(a.mo) && p.wd.includes(a.wd + 1) && !seen.has(p.l)) { seen.add(p.l); days.push({ date: a.date, special: p.l }); }
  }
  for (const h of hs) {
    for (const d of h.days) for (const b of d) { cuts.add(Math.round(b[0] * 60)); cuts.add(Math.round(b[1] * 60)); }
    for (const p of h.wz ?? []) { cuts.add(toMin(p.from)); cuts.add(toMin(p.to) === 1439 ? 1440 : toMin(p.to)); }
    if (h.exc.some((e) => e.mode === 'am')) cuts.add(720);
  }
  const c = [...cuts].filter((x) => x < 1440).sort((x, y) => x - y);
  return days.flatMap((d) => c.map((from, i) => ({ ...d, from, to: c[i + 1] ?? 1440 })));
}
// « lun. au ven. de 12 h à 14 h » à partir des moments retenus.
function whenL(sl: Slot[], all: Slot[]): string {
  if (sl.length === all.length) return 'À toute heure';
  const byDay = new Map<string, { special: string | null; date: string; r: [number, number][] }>();
  for (const s of sl) { const e = byDay.get(s.date + (s.special ?? '')) ?? { special: s.special, date: s.date, r: [] }; const l = e.r[e.r.length - 1]; if (l && l[1] === s.from) l[1] = s.to; else e.r.push([s.from, s.to]); byDay.set(s.date + (s.special ?? ''), e); }
  const rL = (r: [number, number][]) => { const e = hourL;
    return r.length === 1 && r[0][0] === 0 && r[0][1] === 1440 ? 'toute la journée' : r.map(([x, y]) => (x === 0 ? `avant ${e(y)}` : y === 1440 ? `après ${e(x)}` : `de ${e(x)} à ${e(y)}`)).join(' et '); };
  const g = new Map<string, { wd: number[]; dates: string[]; r: string }>();
  for (const d of byDay.values()) { const r = rL(d.r); const k = `${!!d.special}${r}`; const e = g.get(k) ?? { wd: [], dates: [], r }; if (d.special) e.dates.push(/^\d\d\/\d\d$/.test(d.special) ? `le ${d.special}` : d.special); else e.wd.push(moment(d.date, '00:00').wd); g.set(k, e); }
  const parts = [...g.values()].map((e) => {
    if (e.dates.length) return `${e.dates.length > 3 ? `${e.dates.length} jours fériés ou fermetures` : e.dates.join(', ')}, ${e.r}`;
    const wd = e.wd.sort((x, y) => x - y), run = wd.length > 2 && wd[wd.length - 1] - wd[0] === wd.length - 1;
    return `${wd.length === 7 ? 'tous les jours' : run ? `${DAYS[wd[0]]} au ${DAYS[wd[wd.length - 1]]}` : wd.map((x) => DAYS[x]).join(', ')}, ${e.r}`;
  });
  const t = parts.join(' ; '); return t.charAt(0).toUpperCase() + t.slice(1);
}

// Situations où un appelant n'obtient plus la même chose après la publication.
export function impacts(P: Config, D: Config, today = nowParis().date): Impact[] {
  const memo = new Map<string, Map<string, Walk>>();
  const outcomes = (C: Config, w: string, d: Dest) => {
    const k = w + stable(d); let m = memo.get(k);
    if (!m) { m = new Map(branches(C, 'x', moment(today, '10:00'), {}, d).map((b) => [b.keys, b.w])); memo.set(k, m); }
    return m;
  };
  const one = (C: Config, w: string, d: Dest, keys: string): Walk => {
    const m = outcomes(C, w, d); const hit = m.get(keys); if (hit) return hit;
    // Touche absente de ce côté : suite « touche sans effet », ou même parcours s'il n'y a pas de SVI.
    const base = m.get('')!; if (!base.wants) return base;
    const p = new Path(C, { keys }); p.go(d, 'x', 'd'); const r = p.done(); m.set(keys, r); return r;
  };
  const hs = [...P.hor, ...D.hor].filter((h, i, l) => l.findIndex((x) => same(x, h)) === i);
  const used = (C: Config, pub: Config | null) => C.nums.map((n) => schOf(C, n, pub)?.hor);
  const keep = new Set([...used(P, null), ...used(D, P)]);
  const all = slots(hs.filter((h) => keep.has(h.id)), today);
  const found = new Map<string, { nums: string[]; sl: Slot[]; keys: string[]; before: string[]; after: string[] }>();
  const ids = [...new Set([...P.nums, ...D.nums].map((n) => n.id))];
  const NONE = Symbol('absent');
  for (const id of ids) {
    const a = P.nums.find((n) => n.id === id), b = D.nums.find((n) => n.id === id), num = (b ?? a)!.num;
    const mine = new Map<string, { sl: Slot[]; keys: string; menu: boolean; before: string[]; after: string[] }>();
    for (const s of all) {
      const at = moment(s.date, timeOf(Math.floor((s.from + s.to) / 2)));
      const x = a ? entryOf(P, a, at).d : NONE, y = b ? entryOf(D, b, at, P).d : NONE;
      const kx = x === NONE ? [] : [...outcomes(P, 'P', x as Dest).keys()], ky = y === NONE ? [] : [...outcomes(D, 'D', y as Dest).keys()];
      const choices = new Set(['', ...kx, ...ky]);
      for (const keys of choices) {
        const w1 = x === NONE ? null : one(P, 'P', x as Dest, keys), w2 = y === NONE ? null : one(D, 'D', y as Dest, keys);
        if (w1?.sig === w2?.sig && w1 && w2) continue;
        const before = w1 ? w1.short : ['numéro absent'], after = w2 ? w2.short : ['numéro retiré'];
        const k = stable([keys, w1?.sig ?? '-', w2?.sig ?? '-']); const e = mine.get(k) ?? { sl: [], keys, menu: choices.size > 1, before, after }; e.sl.push(s); mine.set(k, e);
      }
    }
    // Les touches d'un SVI qui changent de la même façon tiennent sur une seule ligne.
    const rows = new Map<string, { sl: Slot[]; keys: string[]; before: string[]; after: string[] }>();
    for (const { keys, menu, ...e } of mine.values()) { const l = keys || !menu ? keysL(keys) : 'rien tapé', k = stable([e.before, e.after, e.sl.map((s) => s.date + s.from)]); const r = rows.get(k); if (r) r.keys.push(l); else rows.set(k, { ...e, keys: [l] }); }
    for (const [k, e] of rows) { const kk = k + stable(e.keys), f = found.get(kk); if (f) f.nums.push(num); else found.set(kk, { nums: [num], ...e }); }
  }
  return [...found.values()].sort((x, y) => y.nums.length * y.sl.length - x.nums.length * x.sl.length).map((f) => ({ nums: f.nums, when: whenL(f.sl, all), keys: f.keys.filter(Boolean).join(', '), before: f.before, after: f.after }));
}
