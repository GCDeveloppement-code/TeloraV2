import { Injectable, Logger } from '@nestjs/common';
import { WazoService } from '../wazo/wazo.service';
import { hoursOf, rangeOf, slices, toCalls, type Call, type Range, type Span } from './metrics';

// Lecture du journal d'appels d'un client dans Wazo, page par page, avec une courte mémoire :
// les écrans de l'espace client posent plusieurs fois la même question.
const PAGE = 1000, MAX_ROWS = 30_000, KEEP = 60_000, MAX_KEPT = 24, LANES = 3;
export class TooMany extends Error {}
const key = (s: Span) => (s.period === 'custom' ? `${s.from}/${s.to}` : s.period);
const two = (n: number) => String(n).padStart(2, '0');
type Owner = { id: string; wazoTenantUuid: string };
export interface QueueRow { id: number; name: string; received: number; answered: number; abandoned: number; timeout: number; refused: number; closed: number; wait: number | null; rate: number | null }

@Injectable()
export class PortalCallsService {
  private log = new Logger('Appels de l’espace client');
  private kept = new Map<string, { until: number; v: Promise<unknown> }>();
  constructor(private wazo: WazoService) {}

  // Deux demandes identiques au même moment n'interrogent Wazo qu'une fois. Un échec n'est pas gardé.
  once<T>(key: string, run: () => Promise<T>): Promise<T> {
    const now = Date.now(), k = this.kept.get(key);
    if (k && k.until > now) return k.v as Promise<T>;
    for (const [x, e] of this.kept) if (e.until <= now || this.kept.size >= MAX_KEPT) this.kept.delete(x);
    const v = run(); this.kept.set(key, { until: now + KEEP, v });
    v.catch(() => { if (this.kept.get(key)?.v === v) this.kept.delete(key); });
    return v;
  }

  private async read(tenant: string, from: number, to: number): Promise<Call[]> {
    const rows: any[] = []; let total = 0;
    for (const dir of ['inbound', 'outbound']) {
      const page = (offset: number) => this.wazo.get<any>(`/call-logd/1.0/cdr?recurse=false&order=start&direction=asc&call_direction=${dir}&limit=${PAGE}&offset=${offset}&from=${encodeURIComponent(new Date(from).toISOString())}&until=${encodeURIComponent(new Date(to).toISOString())}`, tenant);
      const first = await page(0), n = Number(first?.filtered ?? first?.total ?? first?.items?.length ?? 0);
      total += n; if (total > MAX_ROWS) throw new TooMany();
      rows.push(...(first?.items ?? []));
      const todo = Array.from({ length: Math.max(0, Math.ceil(n / PAGE) - 1) }, (_, i) => (i + 1) * PAGE);
      await Promise.all(Array.from({ length: LANES }, async () => { for (let o = todo.shift(); o !== undefined; o = todo.shift()) rows.push(...((await page(o))?.items ?? [])); }));
    }
    // Deux pages peuvent se recouvrir si un appel se termine pendant la lecture.
    const ids = new Set<number>(), out = toCalls(rows.filter((r) => !ids.has(r.id) && ids.add(r.id)));
    return out.filter((c) => c.at >= from && c.at < to);
  }

  // Premier appel du journal ; NaN s'il est vide.
  private first(c: Owner): Promise<number> {
    return this.once(`${c.id}|debut`, async () => Date.parse((await this.wazo.get<any>('/call-logd/1.0/cdr?recurse=false&order=start&direction=asc&limit=1', c.wazoTenantUuid))?.items?.[0]?.start ?? ''));
  }
  // Des jours choisis librement peuvent remonter avant le journal : on part alors du premier appel.
  async range(c: Owner, s: Span): Promise<Range> {
    const r = rangeOf(s); if (s.period !== 'custom') return r;
    const at = await this.first(c); return at > r.from ? rangeOf(s, Date.now(), at) : r;
  }
  current(c: Owner, s: Span): Promise<{ range: Range; calls: Call[] }> {
    return this.once(`${c.id}|${key(s)}`, async () => { const range = await this.range(c, s); return { range, calls: await this.read(c.wazoTenantUuid, range.from, range.to) }; });
  }
  // Tout le journal d'une période, morceau par morceau et sans limite de nombre : un morceau trop
  // rempli est coupé en deux. Rien n'est gardé en mémoire.
  async *all(c: Owner, r: { from: number; to: number }): AsyncGenerator<Call[]> {
    const todo = slices(r.from, r.to);
    for (let x = todo.shift(); x; x = todo.shift()) {
      const [from, to] = x; let l: Call[];
      try { l = await this.read(c.wazoTenantUuid, from, to); } catch (e) {
        if (!(e instanceof TooMany) || to - from < 3600_000) throw e;
        const mid = Math.floor((from + to) / 2); todo.unshift([mid, to], [from, mid]); continue;
      }
      yield l;
    }
  }
  // Journal qui commence après le début de la période précédente, ou trop long : pas de comparaison.
  previous(c: Owner, s: Span, r: Range): Promise<Call[] | null> {
    return this.once(`${c.id}|${key(s)}|avant`, async () => {
      const at = await this.first(c);
      return isNaN(at) || at > r.prevFrom ? null : this.read(c.wazoTenantUuid, r.prevFrom, r.prevTo);
    }).catch((e) => { if (!(e instanceof TooMany)) this.log.warn(`${c.id}, comparaison : ${e.message}`); return null; });
  }

  // Files d'attente : chiffres déjà calculés par Wazo, toutes les 6 heures, heure par heure. Une
  // tranche est donc élargie à l'heure pleine. Wazo inclut l'heure de fin et veut fin > début : 9 h à 10 h s'écrit 09:00 à 09:59.
  queues(c: Owner, s: Span, r: Range): Promise<QueueRow[]> {
    const h = hoursOf(s);
    return this.once(`${c.id}|${key(s)}|${h ?? ''}|files`, async () => {
      const q = `from=${encodeURIComponent(new Date(r.from).toISOString())}&until=${encodeURIComponent(new Date(r.to).toISOString())}&timezone=${encodeURIComponent('Europe/Paris')}${h ? `&day_start_time=${two(Math.floor(h[0] / 60))}:00&day_end_time=${two(Math.ceil(h[1] / 60) - 1)}:59` : ''}`;
      const x = await this.wazo.get<any>(`/call-logd/1.0/queues/statistics?${q}`, c.wazoTenantUuid), n = (v: unknown) => Number(v) || 0;
      return ((x?.items ?? []) as any[]).map((i) => ({ id: n(i.queue_id), name: String(i.queue_name ?? ''), received: n(i.received), answered: n(i.answered), abandoned: n(i.abandoned), timeout: n(i.not_answered), refused: n(i.saturated) + n(i.blocked), closed: n(i.closed),
        wait: n(i.answered) ? n(i.average_waiting_time) : null, rate: n(i.received) > n(i.closed) ? n(i.answered) / (n(i.received) - n(i.closed)) : null }));
    });
  }
}
