import { wall } from './open-state';

// Chiffres des appels d'un client, calculés à partir du journal de Wazo (call-logd). Que du
// calcul : rien n'est lu ici. Les heures sont celles de Paris, quel que soit le fuseau du serveur.
//
// Un appel entrant est « décroché » quand quelqu'un a répondu, « messagerie » quand il a fini
// sur une boîte vocale, « manqué » sinon. Les appels internes ne sont jamais comptés.

const HOUR = 3600_000, DAY = 24 * HOUR;
export const PERIODS = ['today', 'yesterday', '7d', '30d', '13w'] as const;
export type Period = (typeof PERIODS)[number];
export type Kind = 'ok' | 'vm' | 'no';
export interface Call {
  id: number; at: number; end: number; out: boolean; kind: Kind;
  wait: number | null; talk: number;              // secondes
  num: string; name: string; did: string;         // correspondant, numéro du client appelé
  user: string | null; who: string;               // salarié qui a répondu ou appelé
}
export interface Range { from: number; to: number; prevFrom: number; prevTo: number; days: number; versus: string }

// ---------- temps ----------
const offs = new Map<number, number>();
const off = (ms: number) => { const h = Math.floor(ms / HOUR); let o = offs.get(h); if (o === undefined) { if (offs.size > 20_000) offs.clear(); o = wall(new Date(h * HOUR)).getTime() - h * HOUR; offs.set(h, o); } return o; };
const toWall = (ms: number) => ms + off(ms);
// Instant réel d'une heure affichée par une horloge à Paris.
const fromWall = (w: number) => { const g = w - off(w); return w - off(g); };
const iso = (w: number) => new Date(w).toISOString().slice(0, 10);

// La comparaison porte toujours sur une durée égale, arrêtée à la même heure, et sur les mêmes
// jours de la semaine pour un jour seul, 7 jours et 13 semaines.
export function rangeOf(p: Period, now = Date.now()): Range {
  const w = toWall(now), d0 = Math.floor(w / DAY) * DAY;
  const [first, last, back, days, versus] = p === 'today' ? [d0, w, 7, 1, 'au même moment, une semaine avant'] : p === 'yesterday' ? [d0 - DAY, d0, 7, 1, 'au même moment, une semaine avant']
    : p === '7d' ? [d0 - 6 * DAY, w, 7, 7, 'aux 7 jours précédents'] : p === '30d' ? [d0 - 29 * DAY, w, 30, 30, 'aux 30 jours précédents'] : [d0 - 90 * DAY, w, 91, 91, 'aux 13 semaines précédentes'];
  const at = (x: number) => (x === w ? now : fromWall(x));
  return { from: at(first), to: at(last), prevFrom: fromWall(first - back * DAY), prevTo: fromWall(last - back * DAY), days, versus };
}

// ---------- lecture du journal ----------
const ms = (s: unknown) => { const n = typeof s === 'string' ? Date.parse(s) : NaN; return isNaN(n) ? null : n; };
const HIDDEN = /^(|anonymous|unknown|unavailable|restricted|private|s)$/i;
export function toCall(c: any): Call | null {
  const at = ms(c.start), out = c.call_direction === 'outbound';
  if (at === null || (!out && c.call_direction !== 'inbound')) return null;
  const vm = c.call_status === 'voicemail' || c.destination_details?.type === 'voicemail';
  const kind: Kind = !out && vm ? 'vm' : c.answered ? 'ok' : 'no';
  const ans = ms(c.answer), fin = ms(c.end), talk = kind === 'ok' ? Math.max(0, Math.round(ans !== null && fin !== null ? (fin - ans) / 1000 : Number(c.duration) || 0)) : 0;
  const num = String((out ? c.requested_extension || c.destination_extension : c.source_extension) ?? '');
  const name = String((out ? '' : c.source_name) ?? '');
  return {
    id: Number(c.id), at, end: Math.max(fin ?? (ans ?? at) + (Number(c.duration) || 0) * 1000, at), out, kind,
    wait: kind === 'ok' && !out && ans !== null && ans >= at ? Math.round((ans - at) / 1000) : null, talk,
    num: HIDDEN.test(num) ? '' : num, name: HIDDEN.test(name) || name === num ? '' : name, did: out ? '' : String(c.requested_extension ?? ''),
    user: (out ? c.source_user_uuid : kind === 'ok' ? c.destination_user_uuid : null) || null,
    who: String((out ? c.source_name : kind === 'ok' ? c.destination_name : '') ?? ''),
  };
}
// Un appel transféré donne plusieurs lignes pour une même conversation : il ne compte qu'une fois.
export function toCalls(items: any[]): Call[] {
  const best: Record<Kind, number> = { ok: 2, vm: 1, no: 0 }, seen = new Map<string, Call>();
  for (const it of items) {
    const c = toCall(it); if (!c) continue;
    const k = `${c.out ? 'o' : 'i'}${it.conversation_id || `#${c.id}`}`, o = seen.get(k);
    if (!o) { seen.set(k, c); continue; }
    const [a, b] = o.at <= c.at ? [o, c] : [c, o], w = best[b.kind] > best[a.kind] ? b : a;
    seen.set(k, { ...a, end: Math.max(a.end, b.end), kind: w.kind, talk: a.talk + b.talk, user: w.user, who: w.who,
      wait: w.wait === null ? null : Math.round((w.at - a.at) / 1000) + w.wait });
  }
  return [...seen.values()].sort((a, b) => b.at - a.at);
}

// ---------- chiffres ----------
const mean = (l: number[]) => (l.length ? Math.round(l.reduce((a, b) => a + b, 0) / l.length) : null);
export function summary(l: Call[]) {
  const inb = l.filter((c) => !c.out), n = (k: Kind) => inb.filter((c) => c.kind === k).length, out = l.filter((c) => c.out), oks = l.filter((c) => c.kind === 'ok');
  const waits = inb.flatMap((c) => (c.wait === null ? [] : [c.wait]));
  return { received: inb.length, answered: n('ok'), voicemail: n('vm'), missed: n('no'), rate: inb.length ? n('ok') / inb.length : null,
    wait: mean(waits), fast: waits.length ? waits.filter((x) => x <= 20).length / waits.length : null,
    talk: mean(oks.map((c) => c.talk)), out: out.length, outOk: out.filter((c) => c.kind === 'ok').length, peak: peak(l) };
}
// Plus grand nombre d'appels avec l'extérieur au même instant, sonnerie comprise.
export function peak(l: Call[]) {
  const e = l.flatMap((c): [number, number][] => (c.end > c.at ? [[c.at, 1], [c.end, -1]] : [])).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let n = 0, top = 0; for (const [, d] of e) { n += d; if (n > top) top = n; }
  return top;
}
type Bucket = { k: string; to: string | null; ok: number; vm: number; no: number; out: number };
// Un jour : par heure. Jusqu'à un mois : par jour. Au-delà : par semaine de 7 jours.
export function series(l: Call[], r: Range): { unit: 'hour' | 'day' | 'week'; items: Bucket[] } {
  const d0 = Math.floor(toWall(r.from) / DAY) * DAY, unit = r.days === 1 ? 'hour' as const : r.days <= 31 ? 'day' as const : 'week' as const;
  const step = unit === 'hour' ? HOUR : unit === 'day' ? DAY : 7 * DAY, n = unit === 'hour' ? 24 : Math.ceil((r.days * DAY) / step);
  const items = Array.from({ length: n }, (_, i): Bucket => ({ k: unit === 'hour' ? String(i) : iso(d0 + i * step), to: unit === 'week' ? iso(d0 + i * step + 6 * DAY) : null, ok: 0, vm: 0, no: 0, out: 0 }));
  for (const c of l) { const b = items[Math.floor((toWall(c.at) - d0) / step)]; if (b) b[c.out ? 'out' : c.kind]++; }
  return { unit, items };
}
// Appels reçus par jour de la semaine (lundi d'abord) et par heure.
export function heat(l: Call[]) {
  const g = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ n: 0, no: 0 })));
  for (const c of l) if (!c.out) { const w = new Date(toWall(c.at)), x = g[(w.getUTCDay() + 6) % 7][w.getUTCHours()]; x.n++; if (c.kind !== 'ok') x.no++; }
  return g;
}

// Deux écritures d'un même numéro (+33, 0033, 0, espaces) se valent.
export const numKey = (s: string) => s.replace(/\D/g, '').replace(/^(?:0033|33|0)(?=\d{9}$)/, '');
export const tidyNum = (s: string) => { const k = numKey(s); return k.length === 9 ? `0${k}` : s; };

// Sans la permission « chiffres par salarié », rien ne doit désigner une personne : ni son nom, ni
// sa ligne directe. Les lignes directes sont alors fondues en une seule.
export interface Line { num: string; type: string; direct: boolean }
export const DIRECT = 'direct';
const lineKey = (s: string) => (s === DIRECT ? s : numKey(s));
export function impersonal(l: Call[], lines: Line[]): { calls: Call[]; lines: Line[] } {
  const direct = new Set(lines.filter((x) => x.direct).map((x) => numKey(x.num)));
  return { calls: l.map((c) => ({ ...c, user: null, who: '', did: direct.has(numKey(c.did)) ? DIRECT : c.did })),
    lines: [...lines.filter((x) => !x.direct), ...(direct.size ? [{ num: DIRECT, type: 'Lignes directes', direct: true }] : [])] };
}
export const lineOf = (lines: Line[]) => { const m = new Map(lines.map((x) => [lineKey(x.num), x.type])); return (did: string) => ({ num: did && did !== DIRECT ? tidyNum(did) : '', label: m.get(lineKey(did)) ?? '' }); };

export function byNumber(l: Call[], lines: Line[]) {
  const label = new Map(lines.map((n) => [lineKey(n.num), n.type])), g = new Map<string, Call[]>();
  for (const n of lines) g.set(lineKey(n.num), []);
  for (const c of l) if (!c.out) { const k = lineKey(c.did); (g.get(k) ?? g.set(k, []).get(k)!).push(c); }
  // Un numéro inconnu de la configuration n'est montré que s'il a reçu des appels.
  return [...g].map(([k, x]) => { const s = summary(x); return { num: k && k !== DIRECT ? tidyNum(k) : '', label: label.get(k) ?? '', received: s.received, answered: s.answered, voicemail: s.voicemail, missed: s.missed, rate: s.rate, wait: s.wait }; })
    .sort((a, b) => b.received - a.received);
}
export function byPerson(l: Call[], users: { key: string; who: string; ext: string }[]) {
  const g = new Map(users.map((u) => [u.key, { id: u.key, name: u.who, ext: u.ext, answered: 0, out: 0, talk: 0, sec: 0 }]));
  for (const c of l) { const u = c.user && g.get(c.user); if (!u) continue; if (c.out) u.out++; else u.answered++; u.sec += c.talk; }
  return [...g.values()].map(({ sec, ...u }) => ({ ...u, talk: sec })).sort((a, b) => b.answered + b.out - a.answered - a.out || a.name.localeCompare(b.name, 'fr'));
}

// ---------- à rappeler ----------
// Un correspondant reste à rappeler tant qu'aucun appel décroché, dans un sens ou dans l'autre,
// n'a suivi son dernier appel manqué. Les numéros masqués ne peuvent pas être rappelés.
export function toCallBack(l: Call[]) {
  const g = new Map<string, Call[]>();
  for (const c of l) { const k = numKey(c.num); if (k.length >= 4) (g.get(k) ?? g.set(k, []).get(k)!).push(c); }
  return [...g.values()].flatMap((x) => {
    const s = [...x].sort((a, b) => b.at - a.at), done = s.find((c) => c.kind === 'ok')?.at ?? 0, lost = s.filter((c) => !c.out && c.kind !== 'ok' && c.at > done);
    if (!lost.length) return [];
    const last = lost[0], tried = s.find((c) => c.out && c.at > last.at);
    return [{ num: tidyNum(last.num), name: last.name, did: last.did, times: lost.length, at: last.at, voicemail: last.kind === 'vm', tried: tried?.at ?? null }];
  }).sort((a, b) => b.at - a.at);
}

// ---------- journal et export ----------
export interface LogQuery { dir?: 'in' | 'out'; kind?: Kind; q?: string }
export function filterCalls(l: Call[], f: LogQuery) {
  const q = (f.q ?? '').trim().toLowerCase(), digits = numKey(q);
  return l.filter((c) => (!f.dir || c.out === (f.dir === 'out')) && (!f.kind || c.kind === f.kind)
    && (!q || `${c.name} ${c.who}`.toLowerCase().includes(q) || (digits.length >= 2 && /^[\d .+()-]+$/.test(q) && `${numKey(c.num)} ${numKey(c.did)} ${c.num}`.includes(digits))));
}
// Une cellule qui commence par un signe de formule est neutralisée : un nom d'appelant vient de l'extérieur.
const cell = (v: string | number) => { const s = String(v).replace(/[\r\n]+/g, ' '), x = /^\s*[=+\-@\t]/.test(s) ? `'${s}` : s; return /[";]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
export const RESULT: Record<Kind, string> = { ok: 'Décroché', vm: 'Messagerie', no: 'Manqué' };
export function toCsv(l: Call[], people: boolean, lines: Line[]) {
  const line = lineOf(lines);
  const head = ['Date', 'Heure', 'Sens', 'Résultat', 'Correspondant', 'Nom affiché', 'Numéro appelé', 'Ligne', 'Attente (s)', 'Conversation (s)', ...(people ? ['Salarié'] : [])];
  const rows = l.map((c) => { const w = new Date(toWall(c.at)).toISOString(); return [w.slice(0, 10), w.slice(11, 16), c.out ? 'Sortant' : 'Entrant', c.out && c.kind !== 'ok' ? 'Sans réponse' : RESULT[c.kind], c.num ? tidyNum(c.num) : 'Masqué', c.name, line(c.did).num, line(c.did).label, c.wait ?? '', c.kind === 'ok' ? c.talk : '', ...(people ? [c.who] : [])]; });
  return `\uFEFF${[head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}
