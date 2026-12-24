import { Injectable, Logger } from '@nestjs/common';
import { WazoService } from '../wazo/wazo.service';
import { rangeOf, toCalls, type Call, type Period, type Range } from './metrics';

// Lecture du journal d'appels d'un client dans Wazo, page par page, avec une courte mémoire :
// les écrans de l'espace client posent plusieurs fois la même question.
const PAGE = 1000, MAX_ROWS = 30_000, KEEP = 60_000, MAX_KEPT = 24, LANES = 3;
export class TooMany extends Error {}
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

  current(c: { id: string; wazoTenantUuid: string }, p: Period): Promise<{ range: Range; calls: Call[] }> {
    return this.once(`${c.id}|${p}`, async () => { const range = rangeOf(p); return { range, calls: await this.read(c.wazoTenantUuid, range.from, range.to) }; });
  }
  // Journal qui commence après le début de la période précédente, ou trop long : pas de comparaison.
  previous(c: { id: string; wazoTenantUuid: string }, p: Period, r: Range): Promise<Call[] | null> {
    return this.once(`${c.id}|${p}|avant`, async () => {
      const first = await this.once(`${c.id}|debut`, () => this.wazo.get<any>('/call-logd/1.0/cdr?recurse=false&order=start&direction=asc&limit=1', c.wazoTenantUuid)), at = Date.parse(first?.items?.[0]?.start ?? '');
      return isNaN(at) || at > r.prevFrom ? null : this.read(c.wazoTenantUuid, r.prevFrom, r.prevTo);
    }).catch((e) => { if (!(e instanceof TooMany)) this.log.warn(`${c.id}, comparaison : ${e.message}`); return null; });
  }

  // Files d'attente : chiffres déjà calculés par Wazo, toutes les 6 heures.
  queues(c: { id: string; wazoTenantUuid: string }, p: Period, r: Range): Promise<QueueRow[]> {
    return this.once(`${c.id}|${p}|files`, async () => {
      const q = `from=${encodeURIComponent(new Date(r.from).toISOString())}&until=${encodeURIComponent(new Date(r.to).toISOString())}&timezone=${encodeURIComponent('Europe/Paris')}`;
      const x = await this.wazo.get<any>(`/call-logd/1.0/queues/statistics?${q}`, c.wazoTenantUuid), n = (v: unknown) => Number(v) || 0;
      return ((x?.items ?? []) as any[]).map((i) => ({ id: n(i.queue_id), name: String(i.queue_name ?? ''), received: n(i.received), answered: n(i.answered), abandoned: n(i.abandoned), timeout: n(i.not_answered), refused: n(i.saturated) + n(i.blocked), closed: n(i.closed),
        wait: n(i.answered) ? n(i.average_waiting_time) : null, rate: n(i.received) > n(i.closed) ? n(i.answered) / (n(i.received) - n(i.closed)) : null }));
    });
  }
}
