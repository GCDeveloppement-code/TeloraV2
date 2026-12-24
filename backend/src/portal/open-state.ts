import type { Hor } from '../config/config.types';

// Ouvert ou fermé maintenant, et jusqu'à quand, d'après les horaires publiés et la
// fermeture en cours. Tout est calculé en heure de Paris : une date « murale » est
// un Date dont les champs UTC portent l'heure affichée par une horloge à Paris.

const DAY = 86400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
export function wall(d: Date): Date {
  const p = Object.fromEntries(FMT.formatToParts(d).map((x) => [x.type, +x.value]));
  return new Date(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute));
}
export const dayKey = (w: Date) => `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`;
export const today = (now = new Date()) => dayKey(wall(now));

const mins = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + (m || 0); };
const startOf = (w: Date) => Math.floor(w.getTime() / DAY) * DAY;

function dayRules(h: Hor, day: number) {
  const d = new Date(day), wd = (d.getUTCDay() + 6) % 7, md = d.getUTCDate(), m = d.getUTCMonth() + 1, key = `${pad(md)}/${pad(m)}`;
  const wz = (h.wz ?? []).filter((p) => p.wd.includes(wd + 1) && p.md.includes(md) && p.m.includes(m)).map((p) => ({ open: p.open, a: mins(p.from), b: p.to === '23:59' ? 1440 : mins(p.to) }));
  const open = [...(h.days[wd] ?? []).map(([a, b]) => ({ a: Math.round(a * 60), b: b >= 23.98 ? 1440 : Math.round(b * 60) })), ...wz.filter((p) => p.open)];
  const shut = [...(h.hol.includes(key) ? [{ a: 0, b: 1440 }] : []), ...h.exc.filter((x) => x.d === key).map((x) => ({ a: x.mode === 'am' ? 720 : 0, b: 1440 })), ...wz.filter((p) => !p.open)];
  return { open, shut };
}
const inside = (l: { a: number; b: number }[], t: number) => l.some((x) => t >= x.a && t < x.b);

function openAt(h: Hor, w: Date) { const s = startOf(w), r = dayRules(h, s), t = (w.getTime() - s) / 60_000; return inside(r.open, t) && !inside(r.shut, t); }
// Premier instant après `from` où l'état vaut `want`, sur 400 jours.
function next(h: Hor, from: Date, want: boolean): Date | null {
  for (let i = 0, s = startOf(from); i < 400; i++, s += DAY) {
    const r = dayRules(h, s);
    for (const t of [...new Set([0, ...[...r.open, ...r.shut].flatMap((x) => [x.a, x.b])])].sort((a, b) => a - b)) {
      const at = s + t * 60_000;
      if (t < 1440 && at > from.getTime() && (inside(r.open, t) && !inside(r.shut, t)) === want) return new Date(at);
    }
  }
  return null;
}

const hour = (w: Date) => { const h = w.getUTCHours(), m = w.getUTCMinutes(); return h === 0 && m === 0 ? 'minuit' : `${h} h${m ? ` ${pad(m)}` : ''}`; };
export const dayLabel = (w: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(w).replace(/\b1 (?=[a-zéû]+$)/, '1er ');
export function when(w: Date, now: Date) {
  const n = Math.round((startOf(w) - startOf(now)) / DAY);
  return n === 0 ? `à ${hour(w)}` : `${n === 1 ? 'demain' : dayLabel(w)} à ${hour(w)}`;
}

export interface OpenState { open: boolean; line: string; byClosure: boolean; ifClosed: string | null }

export function openState(h: Hor, closure: { until: Date | null } | null, at = new Date()): OpenState {
  const now = wall(at);
  // Prochaine ouverture à partir d'un instant, celui-ci compris.
  const reopen = (from: Date) => (openAt(h, from) ? from : next(h, from, true));
  const say = (w: Date | null) => (w ? `Réouverture ${when(w, now)}` : 'Aucune réouverture prévue');
  if (closure) return { open: false, byClosure: true, ifClosed: null, line: closure.until ? say(reopen(wall(closure.until))) : 'Jusqu’à votre réouverture' };
  if (!openAt(h, now)) return { open: false, byClosure: false, ifClosed: null, line: say(next(h, now, true)) };
  const end = next(h, now, false);
  return { open: true, byClosure: false, line: end ? `Jusqu’${startOf(end) === startOf(now) ? when(end, now) : `à ${when(end, now)}`}` : 'À toute heure', ifClosed: say(reopen(new Date(startOf(now) + DAY))) };
}
