// Valeurs proposées à la création d'un groupe, d'une file, d'un menu ou d'horaires (page Admin, « Appels »).
import { num, stored } from '../settings/store';
import type { Numbering } from './wazo-ranges';

export const GROUP_STRATS: [string, string][] = [['all', 'Tous en même temps'], ['rr', 'Chacun son tour'], ['seq', 'Dans l’ordre'], ['rand', 'Au hasard']];
export const QUEUE_STRATS: [string, string][] = [['long', 'Le plus libre'], ['all', 'Tous'], ['rr', 'Chacun son tour'], ['few', 'Le moins sollicité']];
export const OVER: [string, string][] = [['vm', 'Messagerie générale'], ['hang', 'Raccrocher']];

// Jours fériés : date fixe, ou écart avec le dimanche de Pâques.
const DAYS: [string, string, string | number][] = [
  ['jan1', '1er janvier', '01/01'], ['paques', 'Lundi de Pâques', 1], ['mai1', '1er mai', '01/05'], ['mai8', '8 mai', '08/05'], ['ascension', 'Ascension', 39], ['pentecote', 'Lundi de Pentecôte', 50],
  ['juil14', '14 juillet', '14/07'], ['aout15', '15 août', '15/08'], ['nov1', '1er novembre', '01/11'], ['nov11', '11 novembre', '11/11'], ['dec25', '25 décembre', '25/12']];
export const HOLIDAYS = DAYS.map(([k, l]) => [k, l] as [string, string]);
export const ALL_HOLIDAYS = HOLIDAYS.map(([k]) => k);
const picked = () => { const on = stored<string[]>('calls.holidays') ?? ALL_HOLIDAYS; return DAYS.filter(([k]) => on.includes(k)); };

const PENTECOTE = 50;

// Dimanche de Pâques (calendrier grégorien, algorithme de Meeus).
export function easter(y: number) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return new Date(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1));
}
const dm = (d: Date) => d.toISOString().slice(5, 10).split('-').reverse().join('/');
const moving = (y: number, gap: number) => new Date(easter(y).getTime() + gap * 86_400_000);
// Année des fêtes mobiles à programmer : la suivante dès que la dernière, la Pentecôte, est passée.
// Les trois changent ensemble, pour ne toucher aux horaires d'un client qu'une fois par an.
function season(now: Date) {
  const y = now.getUTCFullYear();
  return moving(y, PENTECOTE).getTime() >= Date.UTC(y, now.getUTCMonth(), now.getUTCDate()) ? y : y + 1;
}
export function holidayDates(now = new Date()): string[] {
  const y = season(now);
  return picked().map(([, , d]) => (typeof d === 'string' ? d : dm(moving(y, d))))
    .sort((a, b) => a.slice(3).localeCompare(b.slice(3)) || a.localeCompare(b));
}
// Un jour férié est rangé sans année dans Wazo : la date d'une fête mobile revient donc l'année
// d'après, au mauvais jour. Dates des deux années passées, avec celle qui les remplace.
export function movedHolidays(now = new Date()) {
  const y = season(now), gaps = DAYS.flatMap(([, l, d]) => (typeof d === 'number' ? [{ l, d }] : []));
  const good = new Set([...DAYS.map(([, , d]) => d), ...gaps.map((g) => dm(moving(y, g.d)))]);
  return { y, days: [y - 1, y - 2].flatMap((o) => gaps.map(({ l, d }) => ({ from: dm(moving(o, d)), to: dm(moving(y, d)), l, y: o }))).filter((x) => !good.has(x.from)) };
}
export const fixedHolidays = () => picked().map(([, , d]) => d).filter((d): d is string => typeof d === 'string');

// Semaine type : jours ouverts (0 : lundi) et tranches en heures, au quart d'heure.
export type Hours = { days: number[]; bands: [number, number][] };
export const DEFAULT_HOURS: Hours = { days: [0, 1, 2, 3, 4], bands: [[9, 12.5], [14, 17.5]] };
export const weekOf = (h: Hours = stored<Hours>('calls.hours') ?? DEFAULT_HOURS) => [0, 1, 2, 3, 4, 5, 6].map((d) => (h.days.includes(d) ? h.bands.map((b) => [...b]) : []));
export function checkHours(v: unknown): Hours {
  const bad = (m: string): never => { throw new Error(`Horaires types : ${m}`); };
  const x = (v ?? {}) as Hours;
  if (!Array.isArray(x.days) || !x.days.length || new Set(x.days).size !== x.days.length || x.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) bad('au moins un jour attendu');
  if (!Array.isArray(x.bands) || !x.bands.length || x.bands.length > 3) bad('une à trois tranches attendues');
  let end = -1;
  for (const b of x.bands) {
    if (!Array.isArray(b) || b.length !== 2 || b.some((n) => typeof n !== 'number' || n < 0 || n > 24 || !Number.isInteger(n * 4))) bad('heures au quart d’heure attendues');
    if (b[1] <= b[0]) bad('la fin d’une tranche doit suivre son début');
    if (b[0] <= end) bad('les tranches ne doivent pas se croiser');
    end = b[1];
  }
  return { days: [...x.days].sort((a, b) => a - b), bands: x.bands.map((b) => [b[0], b[1]]) };
}

// Envoyé à la fiche client : tout ce que l'éditeur propose à la création.
// n : numérotation posée à la création du client ; sans elle, les numéros de départ d'avant la page Admin.
export function callDefaults(n: Numbering | null, now?: Date) {
  const at = (r: [string, string], by: number) => Math.min(Number(r[0]) + by, Number(r[1]));
  return {
    first: n ? { user: at(n.user, 20), grp: at(n.group, 2), files: at(n.queue, 1), svi: at(n.queue, 1) } : { user: 120, grp: 602, files: 651, svi: 701 },
    grp: { strat: stored<string>('calls.groupStrat') ?? 'all', ring: num('calls.groupRing') },
    files: { strat: stored<string>('calls.queueStrat') ?? 'long', max: num('calls.queueMax'), pos: stored<boolean>('calls.queuePos') ?? true },
    over: stored<string>('calls.over') ?? 'vm', holidays: holidayDates(now), moved: movedHolidays(now),
  };
}
