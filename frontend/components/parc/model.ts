// Vue du parc : données de l'API et mise en mots.
export type Cause = 'site' | 'off' | 'borne' | 'conf' | 'ref' | 'neuf' | 'fw';
export interface Row {
  id: string; client: { id: string; name: string; partner: string }; model: string; mac: string; version: string; borne: boolean;
  ext: string[]; who: string; cause: Cause; place: string | null; down: string[]; fw: string | null; busy: boolean; offline: boolean;
  since: number | null; exact: boolean; err: string | null; night: boolean;
}
export interface Fleet { at: number; sip: boolean; global: boolean; night: number | null; maxNow: number; maxNight: number; clients: number; total: number; down: number; unread: { id: string; name: string }[]; rows: Row[] }
export interface Done { done: number; later?: number; busy: number; offline: number; skipped: number; failed: number; notRun: number }
export type Act = 'send' | 'reboot' | 'night' | 'update';

export const CAUSES: { k: Cause; l: string; t: 'bad' | 'warn' | 'idle'; q: string }[] = [
  { k: 'site', l: 'Site coupé', t: 'bad', q: 'tous les postes du lieu sont tombés ensemble. Regarder la box ou la connexion internet.' },
  { k: 'off', l: 'Ne répond plus', t: 'bad', q: 'ce poste seul. Regarder son alimentation et son câble.' },
  { k: 'borne', l: 'Combinés absents', t: 'bad', q: 'la borne répond, mais pas tous ses combinés.' },
  { k: 'conf', l: 'Non configuré', t: 'warn', q: 'Wazo n’a pas de configuration valable pour ce poste.' },
  { k: 'ref', l: 'Réglages non appliqués', t: 'warn', q: 'envoyés, mais le poste ne les a pas relus.' },
  { k: 'neuf', l: 'Jamais branché', t: 'idle', q: 'poste préparé, pas encore vu. Ce n’est pas une panne.' },
  { k: 'fw', l: 'Logiciel ancien', t: 'idle', q: 'une version plus récente est installée sur le serveur. Ce n’est pas une panne.' },
];
export const isPanne = (r: Row) => r.cause !== 'neuf' && r.cause !== 'fw';
export const pl = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

export function detail(r: Row): string | null {
  if (r.cause === 'borne') return `${r.down.length > 1 ? 'Numéros' : 'Numéro'} ${r.down.join(', ')}`;
  if (r.cause === 'ref') return r.err ? 'L’envoi a échoué' : null;
  if (r.cause === 'fw') return `${r.version}, dernière : ${r.fw}`;
  return null;
}
export const extOf = (r: Row) => (r.ext.length > 1 ? `Borne, ${pl(r.ext.length, 'numéro')}` : r.ext[0] ?? '');

const hm = (d: Date) => `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`;
export function when(t: number, now: number) {
  const d = new Date(t), y = new Date(now); y.setDate(y.getDate() - 1);
  if (d.toDateString() === new Date(now).toDateString()) return `Aujourd’hui à ${hm(d)}`;
  if (d.toDateString() === y.toDateString()) return `Hier à ${hm(d)}`;
  return `Le ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} à ${hm(d)}`;
}
export function lasting(t: number, now: number) {
  const m = Math.max(1, Math.round((now - t) / 60000));
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
  return pl(Math.floor(m / 1440), 'jour');
}

// Une ligne par poste, sauf un site coupé : une seule ligne pour tous ses postes.
export interface Item { key: string; rows: Row[]; site: boolean }
export function items(rows: Row[]): Item[] {
  const out = new Map<string, Item>();
  for (const r of rows) {
    const key = r.place ?? r.id, it = out.get(key);
    if (it) it.rows.push(r); else out.set(key, { key, rows: [r], site: !!r.place });
  }
  // La panne la plus récente en haut ; ce qui n'est pas une panne à la fin.
  const at = (i: Item) => Math.max(...i.rows.map((r) => r.since ?? 0));
  return [...out.values()].sort((a, b) => Number(isPanne(b.rows[0])) - Number(isPanne(a.rows[0])) || at(b) - at(a) || a.rows[0].client.name.localeCompare(b.rows[0].client.name, 'fr'));
}

export function recap(a: Act, d: Done, hour: number | null): string {
  const later = a === 'night' || a === 'update';
  const l = [
    d.done > 0 && (later ? `${pl(d.done, 'poste')} prévu${d.done > 1 ? 's' : ''} cette nuit, à partir de ${hour} h` : a === 'reboot' ? `Redémarrage demandé à ${pl(d.done, 'poste')}` : `Réglages renvoyés à ${pl(d.done, 'poste')}`),
    !!d.later && `${pl(d.later, 'poste')} hors ligne, réglages pris au redémarrage`,
    d.offline > 0 && `${pl(d.offline, 'poste')} hors ligne, impossible à redémarrer d’ici`,
    d.busy > 0 && `${pl(d.busy, 'poste')} en communication, pas touché${d.busy > 1 ? 's' : ''}`,
    d.skipped > 0 && `${pl(d.skipped, 'poste')} non concerné${d.skipped > 1 ? 's' : ''}`,
    d.failed > 0 && pl(d.failed, 'échec'),
    d.notRun > 0 && `Arrêt après 5 échecs de suite, ${pl(d.notRun, 'poste')} non traité${d.notRun > 1 ? 's' : ''}`,
  ].filter(Boolean);
  return l.join('. ') + '.';
}
