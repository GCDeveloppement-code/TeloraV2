import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { type IntervalHistogram, monitorEventLoopDelay } from 'node:perf_hooks';
import { alert, webhook } from '../alerts/discord';
import type { AuthUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { gcOnly } from '../settings/admin.service';
import { num } from '../settings/store';
import { hostState, isRunning } from '../settings/wazo-upgrade.file';
import { WazoService } from '../wazo/wazo.service';
import { takeHttp } from './http-timer';
import { hostLoad, type HostLoad, isFresh } from './load.file';
import { daysTo, type Facts, fullIn, held, join, level, type Level, merge, METRICS, metric, type Point, resources, room, series, SLOT, slotOf, type Values } from './load.rules';

const EVERY = 60_000, DAY = 86_400_000, FINE = 8, KEEP = 100, RING = 15, HOUR = 3_600_000;
const GO = 1024 ** 3;
export const RANGES: Record<string, { span: number; step: number }> = { '24h': { span: DAY, step: SLOT }, '7j': { span: 7 * DAY, step: 3_600_000 }, '90j': { span: 90 * DAY, step: DAY / 4 } };
type Row = { at: Date; data: unknown };
const pct = (a?: number | null, b?: number | null) => (a != null && b ? (a / b) * 100 : undefined);
export const show = (v: number, u: string) => `${(Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString('fr-FR')}${u ? ` ${u}` : ''}`;

// Relève la charge chaque minute, la garde 100 jours (par 10 minutes, puis par heure au bout de 8 jours), prévient le salon infra quand un seuil est
// tenu, et calcule la place qui reste (page Admin, Charge du serveur).
@Injectable()
export class LoadService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Charge');
  private timer?: ReturnType<typeof setInterval>;
  private lag?: IntervalHistogram;
  private busy = false;
  private ring: { t: number; v: Values }[] = [];
  private silent = 0; // minutes sans mesures de l'hôte
  private told = new Map<string, Level>();
  private ports: { until: number; n: number | undefined } = { until: 0, n: undefined };
  private cache: { at: number; p: Promise<Point[]> } | null = null;
  constructor(private prisma: PrismaService, private wazo: WazoService) {}

  onModuleInit() {
    this.lag = monitorEventLoopDelay({ resolution: 20 }); this.lag.enable();
    this.timer = setInterval(() => void this.tick(), EVERY); this.timer.unref?.();
    void this.tick();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); this.lag?.disable(); }

  // ---------- relevé ----------
  private async portRange(): Promise<number | undefined> {
    if (this.ports.until > Date.now()) return this.ports.n;
    const o = await this.wazo.get<{ options?: Record<string, string> }>('/confd/1.1/asterisk/rtp/general').then((r) => r?.options ?? {}, () => null);
    const n = o ? Number(o.rtpend ?? 20000) - Number(o.rtpstart ?? 10000) + 1 : this.ports.n;
    this.ports = { until: Date.now() + (o ? 60 : 2) * 60_000, n: n && n > 0 ? n : undefined };
    return this.ports.n;
  }
  private async db(): Promise<Values> {
    const t = performance.now();
    const [r] = await this.prisma.$queryRaw<{ mb: number; conn: number; slow: number }[]>`SELECT (pg_database_size(current_database()) / 1048576.0)::float8 AS mb,
      ((SELECT count(*) FROM pg_stat_activity) * 100.0 / current_setting('max_connections')::int)::float8 AS conn,
      coalesce((SELECT max(extract(epoch FROM now() - query_start)) FROM pg_stat_activity WHERE state = 'active' AND datname = current_database() AND pid <> pg_backend_pid()), 0)::float8 AS slow`;
    return { dbms: performance.now() - t, dbmb: r.mb, dbconn: r.conn, dbslow: r.slow };
  }
  private async tel(): Promise<Values> {
    const t = performance.now(), st = await this.wazo.endpointStates();
    if (!st.size) return {}; // Asterisk muet : on ne sait rien, ce n'est pas « zéro poste »
    return { wms: performance.now() - t, phones: [...st.values()].filter((s) => s && !['Unavailable', 'Invalid', 'Unknown'].includes(s)).length };
  }
  static fromHost(h: HostLoad): Values {
    const m = h.machine, w = h.wazo, a = h.telora;
    const v: Record<string, number | null | undefined> = {
      cpu: m.cpu, iowait: m.attente, steal: m.vole, mem: pct(m.mem, m.memTotal), swap: m.swapTotal ? pct(m.swap, m.swapTotal) : undefined, disk: pct(m.disque, m.disqueTotal), inodes: m.inodes, oom: m.tues,
      net: m.rx != null && m.tx != null ? Math.max(m.rx, m.tx) : undefined, drops: m.jetes, track: pct(m.suivi, m.suiviMax), conn: m.suivi,
      calls: w?.appels, trunks: w?.trunks != null && w.trunksOk != null ? w.trunks - w.trunksOk : undefined, loss: w?.perte, jitter: w?.gigue, poor: w?.mauvais, files: pct(w?.fichiers, w?.fichiersMax), fd: w?.fichiers,
      wdown: w?.arretes.length, wrestart: w?.relances, wcpu: w?.cpu, wmem: w?.mem != null ? w.mem / GO : undefined, udp: w?.udpPerdus,
      adown: a?.arretes.length, arestart: a?.relances, acpu: a?.cpu, amem: a?.mem != null ? a.mem / GO : undefined, cert: h.certificat,
    };
    return Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'number' && Number.isFinite(x))) as Values;
  }

  async tick(now = Date.now()) {
    if (this.busy) return;
    this.busy = true;
    try {
      const paused = isRunning(await hostState(), now); // mise à jour de Wazo : sa coupure est voulue
      const [h, db, tel] = await Promise.all([hostLoad(), this.db().catch(() => ({}) as Values), paused ? ({} as Values) : this.tel().catch(() => ({}) as Values)]);
      const http = takeHttp(), v: Values = { ...(isFresh(h, now) ? LoadService.fromHost(h) : {}), ...db, ...tel, aerr: http.errors };
      if (http.p95 !== null) v.ams = http.p95;
      if (this.lag) { v.lag = Math.max(0, this.lag.percentile(99) / 1e6 - 20); this.lag.reset(); }
      if (paused) for (const m of METRICS) if (m.g === 'tel' || m.g === 'wazo') delete v[m.k];
      const best = Math.max(0, ...this.ring.filter((r) => now - r.t <= 10 * 60_000).map((r) => r.v.phones ?? 0));
      if (v.phones !== undefined) v.drop = best >= 10 ? Math.max(0, ((best - v.phones) / best) * 100) : 0;
      this.ring.push({ t: now, v }); this.ring = this.ring.slice(-RING);
      await this.warn(isFresh(h, now), paused);
      await this.save(now, v);
    } catch (e) { this.log.warn((e as Error).message); }
    finally { this.busy = false; }
  }

  private async save(now: number, v: Values) {
    const at = new Date(slotOf(now)), db = this.prisma.loadPoint;
    const cur = (await db.findUnique({ where: { at } })) as Row | null;
    const data = merge((cur?.data ?? {}) as Point['data'], v) as unknown as Prisma.InputJsonValue;
    await db.upsert({ where: { at }, create: { at, data }, update: { data } });
    if (!cur) { await db.deleteMany({ where: { at: { lt: new Date(now - KEEP * DAY) } } }); await this.compact(now); }
  }
  // Au bout de 8 jours, une ligne par heure suffit : l'historique reste léger à relire.
  private async compact(now: number) {
    const end = Math.floor((now - FINE * DAY) / HOUR) * HOUR, db = this.prisma.loadPoint;
    const rows = (await db.findMany({ where: { at: { gte: new Date(end - 3 * DAY), lt: new Date(end) } } })) as unknown as Point[];
    const by = new Map<number, Point[]>();
    for (const r of rows) { const h = Math.floor(+r.at / HOUR) * HOUR; by.set(h, [...(by.get(h) ?? []), r]); }
    for (const [h, l] of by) {
      if (l.length < 2) continue;
      const at = new Date(h), data = join(l.map((r) => r.data)) as unknown as Prisma.InputJsonValue;
      await this.prisma.$transaction([db.deleteMany({ where: { at: { gte: at, lt: new Date(h + HOUR) } } }), db.create({ data: { at, data } })]);
    }
  }

  // ---------- alertes ----------
  private async warn(fresh: boolean, paused: boolean) {
    if (!webhook('infra')) return;
    const limit = num('load.limit'), up: string[] = [], down: string[] = [], next: [string, Level][] = [];
    const say = (k: string, l: string, lv: Level | null, val: string) => {
      const old = this.told.get(k) ?? 'ok'; if (lv === null || lv === old) return;
      if (lv === 'ok') down.push(`${l}${val && ` : ${val}`}`); else if (old !== 'bad') up.push(`${l}${val && ` : ${val}`}`); else return; // de grave à élevé : on attend le retour complet
      next.push([k, lv]);
    };
    this.silent = fresh ? 0 : this.silent + 1;
    say('host', 'Mesures du serveur', fresh ? 'ok' : this.silent >= 3 ? 'warn' : null, fresh ? 'de retour' : 'plus de nouvelles depuis plusieurs minutes');
    for (const m of METRICS) {
      if (m.warn === undefined || m.mute || (paused && (m.g === 'tel' || m.g === 'wazo'))) continue;
      const v = this.ring.map((r) => r.v[m.k]); say(m.k, `${m.l}${m.g === 'wazo' ? ' (Wazo)' : m.g === 'telora' ? ' (Telora)' : ''}`, held(m, v, limit), v.at(-1) === undefined ? '' : show(v.at(-1)!, m.u));
    }
    // Un seul message par minute et par sens : une panne en déclenche souvent plusieurs.
    const sent = [!up.length || (await alert('infra', 'CHARGE DU SERVEUR', up.join(' | '))), !down.length || (await alert('infra', 'CHARGE RÉTABLIE', down.join(' | ')))];
    for (const [k, lv] of next) if (sent[lv === 'ok' ? 1 : 0]) this.told.set(k, lv); // non reçu : redit à la minute suivante
  }

  // ---------- lecture ----------
  private history(): Promise<Point[]> {
    if (this.cache && Date.now() - this.cache.at < 55_000) return this.cache.p;
    const p = this.prisma.loadPoint.findMany({ orderBy: { at: 'asc' } }) as unknown as Promise<Point[]>;
    this.cache = { at: Date.now(), p }; p.catch(() => { this.cache = null; });
    return p;
  }

  async view(u: AuthUser) {
    gcOnly(u);
    const now = Date.now(), limit = num('load.limit'), rate = num('load.callsPer100');
    const [h, points, ports] = await Promise.all([hostLoad(), this.history(), this.portRange()]);
    const fresh = isFresh(h, now), last = this.ring.at(-1)?.v ?? {}, m = h?.machine;
    const facts: Facts = { cores: m?.coeurs ?? undefined, memTotal: m?.memTotal ?? undefined, filesMax: h?.wazo?.fichiersMax ?? undefined, ports, link: num('load.linkMbps') || m?.debitMax || undefined, trackMax: m?.suiviMax ?? undefined };
    const res = resources(points, now, facts, last), free = room(res, limit, rate);
    const disk = daysTo(points, 'disk', 95, now);
    const names: Record<string, string> = { wdown: h?.wazo?.arretes.join(', ') ?? '', adown: h?.telora?.arretes.join(', ') ?? '' };
    return {
      fresh, seen: h?.vu ?? null, since: points[0]?.at ?? null, limit, rate,
      metrics: METRICS.map((x) => ({ k: x.k, g: x.g, l: x.l, u: x.u, q: x.q, agg: x.agg, warn: x.warn === 'limite' ? limit : x.warn ?? null, low: !!x.low, v: last[x.k] ?? null, note: names[x.k] || undefined, lv: last[x.k] === undefined ? null : level(x, last[x.k], limit) })),
      disk: { ...disk, freeGo: m?.disque != null && m.disqueTotal ? (m.disqueTotal - m.disque) / GO : null },
      backup: fresh ? { days: h.sauvegarde } : null,
      resources: res, room: free && { ...free, ...fullIn(points, free.phones, now) },
    };
  }

  async curve(u: AuthUser, k: string, r: string) {
    gcOnly(u);
    const m = metric(k), g = Object.hasOwn(RANGES, r) ? RANGES[r] : undefined; if (!m || !g) throw new BadRequestException('Mesure ou période inconnue');
    const now = Date.now(), pts = (await this.history()).filter((p) => +p.at >= now - g.span);
    return { k, r, from: now - g.span, to: now, step: g.step, points: series(pts, k, g.step) };
  }
}
