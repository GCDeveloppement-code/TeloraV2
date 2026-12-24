import type { Dest, Hor, WazoPeriod } from './config.types';

// Périodes d'un horaire Wazo. Telora n'écrit que des formes simples : une plage
// de la semaine valable toute l'année, un jour férié (journée entière) ou une
// fermeture (journée entière ou dès midi). Tout le reste a été réglé dans Wazo :
// on le montre, et la publication le garde tel quel.

// Comparaison sans tenir compte de l'ordre des clés : le brouillon revient de la
// base (jsonb) avec ses clés dans un autre ordre.
export const stable = (x: unknown): string => JSON.stringify(x ?? null, (_k, v) =>
  (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
export const same = (a: unknown, b: unknown) => stable(a) === stable(b);

// Ce qui identifie une destination : Wazo ajoute à la lecture des noms (group_name…) qui ne comptent pas.
const destId = (d: any): string => {
  if (!d || !d.type || d.type === 'none') return 'none';
  const ids = Object.keys(d).filter((k) => k.endsWith('_id')), keys = ids.length ? ids : Object.keys(d).filter((k) => k.endsWith('_uuid'));
  return stable([d.type, d.exten, d.filename, d.application, ...keys.sort().map((k) => [k, d[k]])]);
};

// Fermeture immédiate en cours : ses périodes sont dans l'horaire, mais n'en font pas partie.
export interface ClosureNow { scheduleId: number; added: any[] }

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const list = (v: number[] | null | undefined, n: number) => (v?.length ? [...v].sort((a, b) => a - b) : range(n));
const parts = (p: any) => ({ wd: list(p.week_days, 7), md: list(p.month_days, 31), m: list(p.months, 12) });
const slot = (p: any) => stable([p.hours_start, p.hours_end, list(p.month_days, 31), list(p.months, 12)]);

// Retire les périodes d'une fermeture immédiate, une seule fois chacune : un jour
// férié tombant pendant la fermeture a la même forme et doit rester.
export function withoutAdded(periods: any[] | null | undefined, added: any[] | null | undefined): any[] {
  const out = [...(periods ?? [])];
  for (const a of added ?? []) {
    const twins = out.map((p, i) => ({ p, i })).filter((x) => slot(x.p) === slot(a));
    const hit = twins.filter((x) => destId(x.p.destination) === destId(a.destination)).pop() ?? twins.pop();
    if (hit) out.splice(hit.i, 1);
  }
  return out;
}

export const ownOpen = (p: any) => { const { md, m } = parts(p); return md.length === 31 && m.length === 12; };
export function ownExc(p: any, closed: any) {
  const { wd, md, m } = parts(p);
  return wd.length === 7 && (p.month_days ?? []).length === 1 && (p.months ?? []).length === 1 && md.length === 1 && m.length === 1
    && ['00:00', '12:00'].includes(p.hours_start) && p.hours_end === '23:59'
    && (p.destination === undefined || destId(p.destination) === destId(closed));
}

const MONTHS = ['janv.', 'févr.', 'mars', 'avril', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const DAYS = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
function spans(v: number[], name: (n: number) => string) {
  const g: number[][] = [];
  for (const n of v) { const l = g[g.length - 1]; if (l && l[1] === n - 1) l[1] = n; else g.push([n, n]); }
  return g.map(([a, b]) => (a === b ? name(a) : `${name(a)} au ${name(b)}`)).join(', ');
}

export function wazoPeriod(p: any, open: boolean, closed: any, toDest: (d: any) => Dest | null): WazoPeriod {
  const { wd, md, m } = parts(p);
  const l = [wd.length < 7 ? spans(wd, (n) => DAYS[n - 1]) : '', md.length < 31 ? spans(md, String) : '', m.length < 12 ? spans(m, (n) => MONTHS[n - 1]) : ''].filter(Boolean).join(' ') || 'Tous les jours';
  const d = open ? null : toDest(p.destination);
  return { k: periodKey(p, open), open, l, from: p.hours_start, to: p.hours_end, wd, md, m, ...(d && destId(p.destination) !== destId(closed) ? { d } : {}) };
}
export const periodKey = (p: any, open: boolean) => { const { wd, md, m } = parts(p); return `${open ? 'o' : 'c'}:${p.hours_start}-${p.hours_end}:${wd}:${md}:${m}`; };

// Périodes de Wazo que Telora n'édite pas, moins celles retirées dans le brouillon.
export function wazoOnly(sch: any, exceptional: any[], removed: string[] = []) {
  const left = (open: boolean) => (p: any) => !removed.includes(periodKey(p, open));
  return {
    open: ((sch.open_periods ?? []) as any[]).filter((p) => !ownOpen(p)).filter(left(true)),
    exc: exceptional.filter((p) => !ownExc(p, sch.closed_destination)).filter(left(false)),
  };
}

// Le brouillon suit toujours les périodes présentes dans Wazo ; il ne retient que celles à retirer.
export function settlePeriods(h: Hor, pub: Hor | undefined): Hor {
  const { wz: _wz, wzx, ...rest } = h;
  const all = pub?.wz ?? [], gone = (wzx ?? []).filter((k) => all.some((x) => x.k === k)), wz = all.filter((x) => !gone.includes(x.k));
  return { ...rest, ...(wz.length ? { wz } : {}), ...(gone.length ? { wzx: gone } : {}) };
}
