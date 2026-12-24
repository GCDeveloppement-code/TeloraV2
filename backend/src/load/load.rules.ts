// Charge du serveur : mesures suivies, seuils, tendances et place restante.
// Fonctions pures, testées à part (test/load.test.js).

export type Level = 'ok' | 'warn' | 'bad';
export type Group = 'machine' | 'tel' | 'wazo' | 'telora';
export type Values = Record<string, number>;
export interface Metric {
  k: string; g: Group; l: string; u: string;
  agg: 'moy' | 'max';                 // valeur d'une tranche : moyenne, ou plus haut (ce qui compte pour un pic)
  warn?: number | 'limite'; bad?: number; low?: boolean; // low : c'est une valeur basse qui inquiète
  hold?: number;                      // minutes de suite avant de prévenir
  mute?: boolean;                     // déjà annoncé ailleurs (alerts/infra.service.ts)
  q?: string;
}
// Seuils sans source officielle : valeurs d'usage, à ajuster quand le parc sera en service.
export const METRICS: Metric[] = [
  { k: 'cpu', g: 'machine', l: 'Processeur', u: '%', agg: 'moy', warn: 'limite', bad: 95, hold: 10 },
  { k: 'mem', g: 'machine', l: 'Mémoire', u: '%', agg: 'moy', warn: 'limite', bad: 95, hold: 10 },
  { k: 'disk', g: 'machine', l: 'Disque', u: '%', agg: 'max', warn: 'limite', bad: 92, mute: true },
  { k: 'iowait', g: 'machine', l: 'Attente du disque', u: '%', agg: 'moy', warn: 10, bad: 25, hold: 10, q: 'Temps passé par le processeur à attendre le disque.' },
  { k: 'steal', g: 'machine', l: 'Processeur pris par l’hébergeur', u: '%', agg: 'moy', warn: 5, bad: 15, hold: 10, q: 'Temps de processeur promis au serveur mais donné à d’autres clients de l’hébergeur. Il hache la voix même quand le serveur paraît libre.' },
  { k: 'swap', g: 'machine', l: 'Mémoire sur disque (swap)', u: '%', agg: 'moy', warn: 50, bad: 90, hold: 10 },
  { k: 'inodes', g: 'machine', l: 'Nombre de fichiers sur le disque', u: '%', agg: 'max', warn: 80, bad: 92, hold: 5 },
  { k: 'oom', g: 'machine', l: 'Programmes tués faute de mémoire', u: '', agg: 'max', warn: 1, bad: 1, hold: 1 },
  { k: 'net', g: 'machine', l: 'Débit réseau', u: 'Mbit/s', agg: 'max', q: 'Le plus chargé des deux sens.' },
  { k: 'drops', g: 'machine', l: 'Paquets réseau perdus', u: '%', agg: 'moy', warn: 0.5, bad: 2, hold: 5 },
  { k: 'track', g: 'machine', l: 'Connexions suivies par le pare-feu', u: '%', agg: 'max', warn: 'limite', bad: 95, hold: 3, q: 'Au-delà de 100 %, le pare-feu jette les nouveaux appels.' },

  { k: 'calls', g: 'tel', l: 'Appels en cours', u: '', agg: 'max' },
  { k: 'phones', g: 'tel', l: 'Postes connectés', u: '', agg: 'moy' },
  { k: 'drop', g: 'tel', l: 'Postes perdus en 10 min', u: '%', agg: 'max', warn: 20, bad: 50, hold: 2, q: 'Chute soudaine des postes connectés, chez tous les clients réunis.' },
  { k: 'trunks', g: 'tel', l: 'Trunks non enregistrés', u: '', agg: 'max', warn: 1, bad: 3, hold: 5 },
  { k: 'loss', g: 'tel', l: 'Voix perdue', u: '%', agg: 'moy', warn: 1, bad: 3, hold: 5, q: 'Part des paquets de voix perdus, en moyenne sur les appels en cours. La voix se dégrade à partir de 1 %.' },
  { k: 'jitter', g: 'tel', l: 'Gigue de la voix', u: 'ms', agg: 'moy', warn: 30, bad: 50, hold: 5, q: 'Irrégularité d’arrivée de la voix. Au-delà de 30 ms, elle peut être hachée.' },
  { k: 'poor', g: 'tel', l: 'Appels de mauvaise qualité', u: '%', agg: 'max', warn: 10, bad: 30, hold: 5, q: 'Appels en cours avec au moins 3 % de voix perdue ou 30 ms de gigue.' },
  { k: 'files', g: 'tel', l: 'Fichiers ouverts d’Asterisk', u: '%', agg: 'max', warn: 'limite', bad: 95, hold: 3, q: 'Chaque appel en ouvre une dizaine. À 100 %, plus aucun appel ne passe.' },

  { k: 'wdown', g: 'wazo', l: 'Services arrêtés', u: '', agg: 'max', warn: 1, bad: 1, hold: 3 },
  { k: 'wrestart', g: 'wazo', l: 'Services relancés', u: '', agg: 'max', warn: 1, bad: 3, hold: 1, q: 'Un service qui plante est relancé tout seul : à répétition, une panne se prépare.' },
  { k: 'wcpu', g: 'wazo', l: 'Processeur utilisé', u: 'cœurs', agg: 'moy' },
  { k: 'wmem', g: 'wazo', l: 'Mémoire utilisée', u: 'Go', agg: 'moy' },
  { k: 'wms', g: 'wazo', l: 'Temps de réponse', u: 'ms', agg: 'moy', warn: 2000, bad: 8000, hold: 5 },
  { k: 'udp', g: 'wazo', l: 'Paquets SIP ou voix jetés', u: 'par min', agg: 'max', warn: 50, bad: 500, hold: 3, q: 'Arrivés jusqu’à Wazo, mais trop vite pour être lus.' },

  { k: 'adown', g: 'telora', l: 'Conteneurs arrêtés', u: '', agg: 'max', warn: 1, bad: 1, hold: 3 },
  { k: 'arestart', g: 'telora', l: 'Conteneurs relancés', u: '', agg: 'max', warn: 1, bad: 3, hold: 1 },
  { k: 'acpu', g: 'telora', l: 'Processeur utilisé', u: 'cœurs', agg: 'moy' },
  { k: 'amem', g: 'telora', l: 'Mémoire utilisée', u: 'Go', agg: 'moy' },
  { k: 'ams', g: 'telora', l: 'Temps de réponse', u: 'ms', agg: 'moy', warn: 3000, bad: 10000, hold: 5, q: '95 demandes sur 100 répondent plus vite.' },
  { k: 'aerr', g: 'telora', l: 'Erreurs', u: 'par min', agg: 'max', warn: 5, bad: 20, hold: 3 },
  { k: 'lag', g: 'telora', l: 'File d’attente interne', u: 'ms', agg: 'moy', warn: 100, bad: 500, hold: 5, q: 'Retard pris par Telora sur son travail.' },
  { k: 'dbms', g: 'telora', l: 'Réponse de la base', u: 'ms', agg: 'moy', warn: 100, bad: 1000, hold: 5 },
  { k: 'dbmb', g: 'telora', l: 'Taille de la base', u: 'Mo', agg: 'max' },
  { k: 'dbconn', g: 'telora', l: 'Connexions à la base', u: '%', agg: 'max', warn: 70, bad: 90, hold: 3 },
  { k: 'dbslow', g: 'telora', l: 'Requête la plus longue', u: 's', agg: 'max', warn: 30, bad: 120, hold: 2 },
  { k: 'cert', g: 'telora', l: 'Certificats encore valables', u: 'j', agg: 'moy', warn: 20, bad: 7, low: true, hold: 5, q: 'Renouvelés tout seuls 30 jours avant la fin : en dessous de 20 jours, le renouvellement a échoué.' },
];
export const metric = (k: string) => METRICS.find((m) => m.k === k);

export function level(m: Metric, v: number, limit: number): Level {
  const w = m.warn === 'limite' ? limit : m.warn;
  if (w === undefined) return 'ok';
  const over = (x: number) => (m.low ? v <= x : v >= x);
  // La limite réglable peut dépasser le seuil grave : il ne passe jamais dessous.
  if (m.bad !== undefined && over(m.warn === 'limite' ? Math.max(m.bad, limit) : m.bad)) return 'bad';
  return over(w) ? 'warn' : 'ok';
}
// Niveau tenu pendant toute la durée demandée : un pic d'une minute ne réveille personne.
export function held(m: Metric, last: (number | undefined)[], limit: number): Level | null {
  const n = m.hold ?? 1, l = last.slice(-n);
  if (l.length < n || l.some((v) => v === undefined)) return null;
  const lv = l.map((v) => level(m, v!, limit));
  return lv.every((x) => x === 'bad') ? 'bad' : lv.every((x) => x !== 'ok') ? 'warn' : lv.every((x) => x === 'ok') ? 'ok' : null;
}

// ---------- tranches de 10 minutes ----------
export const SLOT = 600_000;
export const slotOf = (t: number) => Math.floor(t / SLOT) * SLOT;
export type Cell = [number, number, number]; // somme, nombre, maximum
export type Point = { at: Date; data: Record<string, Cell> };
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
export function merge(cur: Record<string, Cell>, v: Values): Record<string, Cell> {
  const out = { ...cur };
  for (const [k, x] of Object.entries(v)) if (Number.isFinite(x)) { const c = out[k]; out[k] = c ? [r4(c[0] + x), c[1] + 1, Math.max(c[2], r4(x))] : [r4(x), 1, r4(x)]; }
  return out;
}
// Réunit plusieurs tranches en une (une heure pour l'historique ancien, un pas de courbe).
export function join(list: Record<string, Cell>[]): Record<string, Cell> {
  const out: Record<string, Cell> = {};
  for (const d of list) for (const [k, c] of Object.entries(d)) { const o = out[k]; out[k] = o ? [r4(o[0] + c[0]), o[1] + c[1], Math.max(o[2], c[2])] : [...c]; }
  return out;
}
export const avg = (c: Cell | undefined) => (c && c[1] ? c[0] / c[1] : undefined);

// Courbe : la moyenne et le plus haut de chaque pas. Un trou dans les mesures reste un trou.
export function series(points: Point[], k: string, step: number): [number, number, number][] {
  const by = new Map<number, Cell>();
  for (const p of points) { const c = p.data[k]; if (!c) continue; const t = Math.floor(+p.at / step) * step, o = by.get(t); by.set(t, o ? [o[0] + c[0], o[1] + c[1], Math.max(o[2], c[2])] : [...c]); }
  return [...by].sort((a, b) => a[0] - b[0]).map(([t, c]) => [t, r4(c[0] / c[1]), c[2]]);
}

// ---------- tendances ----------
export type Fit = { slope: number; base: number; r2: number; n: number };
export function fit(xy: [number, number][]): Fit | null {
  const n = xy.length; if (n < 2) return null;
  const mx = xy.reduce((s, p) => s + p[0], 0) / n, my = xy.reduce((s, p) => s + p[1], 0) / n;
  let a = 0, b = 0, c = 0; for (const [x, y] of xy) { a += (x - mx) * (y - my); b += (x - mx) ** 2; c += (y - my) ** 2; }
  if (!b) return null;
  const slope = a / b; return { slope, base: my - slope * mx, r2: c ? (a * a) / (b * c) : 0, n };
}
const DAY = 86_400_000;
// Jours avant d'atteindre « cap », d'après les pics de chaque jour. null : pas assez de recul, ou ça ne monte pas.
export function daysTo(points: Point[], k: string, cap: number, now: number, keep = 30): { days: number | null; ready: boolean } {
  const d = series(points.filter((p) => +p.at > now - keep * DAY), k, DAY).map(([t, , max]) => [t / DAY, max] as [number, number]);
  if (d.length < 8) return { days: null, ready: false };
  const f = fit(d)!; const last = Math.max(...d.slice(-3).map((x) => x[1]));
  if (last >= cap) return { days: 0, ready: true };
  if (!f || f.slope <= 0 || f.r2 < 0.5) return { days: null, ready: true };
  const days = (cap - last) / f.slope; return { days: days > 1825 ? null : Math.round(days), ready: true };
}
const quant = (l: number[], q: number) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };

// Coût d'un appel (ou d'un poste) mesuré ici : il faut assez de relevés et assez d'écart entre eux.
export function unitCost(points: Point[], x: string, y: string, minSpread: number): number | null {
  const xy = points.flatMap((p) => { const a = avg(p.data[x]), b = avg(p.data[y]); return a === undefined || b === undefined ? [] : [[a, b] as [number, number]]; });
  if (xy.length < 200) return null;
  const xs = xy.map((p) => p[0]); if (quant(xs, 0.95) - quant(xs, 0.05) < minSpread) return null;
  const f = fit(xy); return f && f.slope > 0 && f.r2 >= 0.5 ? f.slope : null;
}

// ---------- place restante ----------
// Coût d'un appel tant que ce serveur n'en a pas assez vu : 0,0057 cœur et 11 fichiers mesurés le
// 24/12/2026 sur un Asterisk 20 d'essai (50 appels enregistrés, sans transcodage). Le processeur est
// doublé, car Wazo travaille aussi autour d'Asterisk à chaque appel.
export const EST_CPU = 0.012, EST_FILES = 11;
// Exacts : un appel relie deux postes ou un poste et un trunk, soit deux flux par sens.
export const PORTS_CALL = 4;            // voix et contrôle, pour chaque côté
export const MBIT_CALL = 0.1744;        // G.711 toutes les 20 ms, en-têtes compris, dans chaque sens
export const TRACK_CALL = 4, TRACK_PHONE = 1;

export type Source = 'exact' | 'mesure' | 'estime';
export interface Resource { k: string; l: string; u: string; cap: number | null; used: number; call: number; phone: number; src: Source | null }
export type Facts = { cores?: number; memTotal?: number; filesMax?: number; ports?: number; link?: number; trackMax?: number };
const GO = 1024 ** 3;

// Occupation retenue : le pic habituel des 7 derniers jours, pas l'instant présent.
export function resources(points: Point[], now: number, f: Facts, live: Values): Resource[] {
  const week = points.filter((p) => +p.at > now - 7 * DAY);
  const peak = (k: string, m: 'moy' | 'max' = 'max') => { const l = week.flatMap((p) => { const c = p.data[k]; return c ? [m === 'max' ? c[2] : avg(c)!] : []; }); return l.length ? quant(l, 0.98) : live[k] ?? 0; };
  const cpu = unitCost(points, 'calls', 'wcpu', 10), files = unitCost(points, 'calls', 'fd', 10), mem = unitCost(points, 'phones', 'wmem', 50);
  const calls = peak('calls'), phones = peak('phones');
  return [
    { k: 'cpu', l: 'Processeur', u: 'cœurs', cap: f.cores ?? null, used: (peak('cpu', 'moy') / 100) * (f.cores ?? 0), call: cpu ?? EST_CPU, phone: 0, src: cpu ? 'mesure' : 'estime' },
    { k: 'files', l: 'Fichiers ouverts d’Asterisk', u: '', cap: f.filesMax ?? null, used: peak('fd'), call: files ?? EST_FILES, phone: 0, src: files ? 'mesure' : 'estime' },
    { k: 'ports', l: 'Ports de voix', u: '', cap: f.ports ?? null, used: calls * PORTS_CALL, call: PORTS_CALL, phone: 0, src: 'exact' },
    { k: 'net', l: 'Réseau', u: 'Mbit/s', cap: f.link || null, used: peak('net'), call: MBIT_CALL, phone: 0, src: 'exact' },
    { k: 'track', l: 'Pare-feu', u: '', cap: f.trackMax ?? null, used: Math.max(peak('conn'), calls * TRACK_CALL + phones * TRACK_PHONE), call: TRACK_CALL, phone: TRACK_PHONE, src: 'exact' },
    { k: 'mem', l: 'Mémoire', u: 'Go', cap: f.memTotal ? f.memTotal / GO : null, used: (peak('mem', 'moy') / 100) * ((f.memTotal ?? 0) / GO), call: 0, phone: mem ?? 0, src: mem ? 'mesure' : null },
  ];
}
// Postes qu'on peut encore ajouter sans dépasser la limite. rate : appels en même temps pour 100 postes.
export function room(list: Resource[], limit: number, rate: number): { phones: number; by: string } | null {
  let best: { phones: number; by: string } | null = null;
  for (const r of list) {
    const per = (r.call * rate) / 100 + r.phone; if (r.cap === null || !r.src || !per) continue;
    const n = Math.max(0, Math.floor((r.cap * (limit / 100) - r.used) / per));
    if (!best || n < best.phones) best = { phones: n, by: r.k };
  }
  return best;
}
// Quand la place sera prise, au rythme où les postes s'ajoutent.
export function fullIn(points: Point[], free: number, now: number): { days: number | null; ready: boolean } {
  const d = series(points, 'phones', DAY).map(([t, , max]) => [t / DAY, max] as [number, number]).filter(([t]) => t * DAY > now - 90 * DAY);
  if (d.length < 14) return { days: null, ready: false };
  const f = fit(d); if (!f || f.slope <= 0 || f.r2 < 0.5) return { days: null, ready: true };
  const days = free / f.slope; return { days: days > 1825 ? null : Math.round(days), ready: true };
}
