import { BadRequestException, ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { nightlyOn } from '../devices/clock';
import { reloadView } from '../devices/reload-state';
import { MIN, num } from '../settings/store';
import { deadPlaces, isBusy, isDown, judge, looksGlobal, newerFirmware, PANNES, toDevices, type FleetDevice, type Pkgs, type Verdict } from './parc.rules';

// Vue du parc : les postes de tous les clients, ce qui est en panne, pourquoi et depuis quand,
// et des actions groupées (comptes GC).
//
// Une photo du parc demande deux lectures par client : elle est gardée 20 s et partagée entre
// les écrans ouverts. Une photo est aussi prise toutes les 2 minutes pour dater les pannes.
//
// Prudence des actions groupées : un poste en communication n'est jamais touché, un poste hors
// ligne n'est pas appelé (il prendra ses réglages en redémarrant), et tout s'arrête après
// 5 échecs de suite.

export type ParcAction = 'send' | 'reboot' | 'night' | 'update';
export const MAX_NOW = 100, MAX_NIGHT = 500;
const KEEP = 20_000, EVERY = 2 * MIN, WIDE = 6, LANES = 4, FAILS = 5;
const NAMES: Record<ParcAction, string> = {
  send: 'Réglages renvoyés (parc)', reboot: 'Postes redémarrés (parc)', night: 'Envoi des réglages prévu cette nuit (parc)', update: 'Mise à jour des postes prévue cette nuit (parc)',
};
type Cl = { id: string; name: string; partnerId: string; partner: { id: string; name: string; color: string }; wazoTenantUuid: string; meta: unknown };
type Snap = { at: number; sip: boolean; global: boolean; clients: Cl[]; unread: string[]; devs: FleetDevice[]; verdicts: Map<string, Verdict>; sync: Map<string, any>; since: Map<string, { since: Date; exact: boolean }> };

// Au plus n tâches en même temps, dans l'ordre.
async function pool<T>(n: number, list: T[], fn: (x: T) => Promise<unknown>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) await fn(list[i++]); }));
}

@Injectable()
export class ParcService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Parc');
  private timer?: ReturnType<typeof setInterval>;
  private snap: Snap | null = null;
  private inflight: Promise<Snap> | null = null;
  private lastSeen = new Map<string, number>(); // client -> dernière lecture réussie
  private pkgs = new Map<string, { until: number; v: Pkgs | null }>();
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.photo().catch((e) => this.log.warn((e as Error).message)), EVERY);
    this.timer.unref?.();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  // Photo du parc entier. Le périmètre du compte est appliqué ensuite, à la sortie.
  async photo(maxAge = 0): Promise<Snap> {
    if (this.snap && Date.now() - this.snap.at < maxAge) return this.snap;
    return (this.inflight ??= this.take().finally(() => { this.inflight = null; }));
  }
  private async take(): Promise<Snap> {
    const at = Date.now();
    const clients = (await this.prisma.client.findMany({ include: { partner: true }, orderBy: { name: 'asc' } })) as unknown as Cl[];
    const states = await this.wazo.endpointStates();
    const sip = states.size > 0; // vide : Asterisk n'a pas répondu, on ne sait rien de personne
    const unread: string[] = []; const devs: FleetDevice[] = [];
    await pool(WIDE, clients, async (c) => {
      try {
        const [l, d] = await Promise.all([this.wazo.get<{ items: any[] }>('/confd/1.1/lines?recurse=false', c.wazoTenantUuid), this.wazo.get<{ items: any[] }>('/confd/1.1/devices', c.wazoTenantUuid)]);
        devs.push(...toDevices(c.id, d.items, l.items, states));
      } catch { unread.push(c.id); }
    });
    const sync = new Map<string, any>(((await (this.prisma as any).deviceSync.findMany({}).catch(() => [])) as any[]).map((r) => [r.deviceId, r]));
    const fw = new Map<string, Pkgs | null>();
    for (const p of new Set(devs.filter((d) => /yealink/i.test(d.plugin)).map((d) => d.plugin))) fw.set(p, await this.packages(p));
    const places = deadPlaces(devs);
    const verdicts = new Map(devs.map((d) => [d.id, judge(d, places.get(d.id) ?? null, reloadView(sync.get(d.id)), newerFirmware(d, fw.get(d.plugin)))]));
    const s: Snap = { at, sip, global: sip && looksGlobal(devs), clients, unread, devs, verdicts, sync, since: new Map() };
    s.since = await this.track(s).catch((e) => { this.log.warn(`Suivi des pannes : ${(e as Error).message}`); return new Map(); });
    return (this.snap = s);
  }

  // Micrologiciels installés dans Wazo pour un greffon : ils changent rarement, relus toutes les heures.
  private async packages(plugin: string): Promise<Pkgs | null> {
    const c = this.pkgs.get(plugin);
    if (c && c.until > Date.now()) return c.v;
    const v = await this.wazo.provd<{ pkgs?: Pkgs }>('GET', `/pg_mgr/plugins/${encodeURIComponent(plugin)}/install/installed`).then((r) => r?.pkgs ?? null, () => null);
    this.pkgs.set(plugin, { until: Date.now() + (v ? 60 : 5) * MIN, v });
    return v;
  }

  // Date le début des pannes. L'heure n'est sûre que si le client a été lu peu avant : sinon la
  // panne a pu commencer plus tôt (redémarrage de Telora, Wazo illisible un moment).
  private async track(s: Snap) {
    const db = (this.prisma as any).posteDown;
    const rows = new Map<string, any>(((await db.findMany({})) as any[]).map((r) => [r.deviceId, r]));
    if (!s.sip) return rows;
    const read = new Set(s.clients.filter((c) => !s.unread.includes(c.id)).map((c) => c.id));
    const down = s.devs.filter((d) => ['site', 'off', 'borne'].includes(s.verdicts.get(d.id)!.cause ?? ''));
    const ids = new Set(down.map((d) => d.id));
    const known = new Set(s.clients.map((c) => c.id));
    const gone = [...rows.values()].filter((r) => !ids.has(r.deviceId) && (read.has(r.clientId) || !known.has(r.clientId))).map((r) => r.deviceId);
    const born = down.filter((d) => !rows.has(d.id)).map((d) => ({ deviceId: d.id, clientId: d.clientId, since: new Date(s.at), exact: s.at - (this.lastSeen.get(d.clientId) ?? 0) < 3 * EVERY }));
    if (gone.length) await db.deleteMany({ where: { deviceId: { in: gone } } });
    if (born.length) await db.createMany({ data: born, skipDuplicates: true });
    for (const c of read) this.lastSeen.set(c, s.at);
    for (const id of gone) rows.delete(id);
    for (const r of born) rows.set(r.deviceId, r);
    return rows;
  }

  async view(user: AuthUser) {
    const s = await this.photo(KEEP);
    const mine = new Map(s.clients.filter((c) => user.kind === 'GC' || (!!user.partnerId && c.partnerId === user.partnerId)).map((c) => [c.id, c]));
    const devs = s.devs.filter((d) => mine.has(d.clientId));
    const pend = (c: Cl) => { const p = (c.meta as any)?.pendingSync; return Array.isArray(p) ? p.map(String) : []; };
    const rows = !s.sip ? [] : devs.flatMap((d) => {
      const v = s.verdicts.get(d.id)!, c = mine.get(d.clientId)!, y = s.sync.get(d.id), t = s.since.get(d.id), p = pend(c);
      if (!v.cause) return [];
      return [{
        id: d.id, client: { id: c.id, name: c.name, partner: c.partner.name }, model: d.model, mac: d.mac, version: d.version, borne: d.borne,
        ext: d.lines.map((l) => l.ext).filter(Boolean), who: d.lines[0].who, cause: v.cause, place: v.place, down: v.downLines.map((l) => l.ext), fw: v.fw, busy: isBusy(d), offline: isDown(d),
        since: t ? new Date(t.since).getTime() : v.cause === 'ref' && y?.at ? new Date(y.at).getTime() : null, exact: t ? !!t.exact : true,
        err: v.cause === 'ref' ? y?.err ?? null : null, night: p.includes('*') || p.includes(d.id),
      }];
    });
    return {
      at: s.at, sip: s.sip, global: s.global, night: nightlyOn() ? num('clock.hour') : null, maxNow: MAX_NOW, maxNight: MAX_NIGHT,
      clients: mine.size, total: devs.length, down: rows.filter((r) => PANNES.includes(r.cause)).length,
      unread: s.unread.filter((id) => mine.has(id)).map((id) => ({ id, name: mine.get(id)!.name })), rows,
    };
  }

  // Action sur plusieurs postes. Le client de chaque poste vient de Wazo, jamais du navigateur.
  async act(user: AuthUser, action: ParcAction, ids: string[], ip: string) {
    if (user.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC');
    const want = [...new Set(ids)], later = action === 'night' || action === 'update', max = later ? MAX_NIGHT : MAX_NOW;
    if (want.length > max) throw new BadRequestException(`${max} postes au plus à la fois`);
    if (later && !nightlyOn()) throw new BadRequestException('La tâche de nuit est arrêtée (Admin, Postes)');
    // État relu à l'instant : un poste a pu décrocher depuis l'affichage.
    const s = await this.photo();
    if (!s.sip) throw new ServiceUnavailableException('État des postes illisible : rien n’a été envoyé');
    const devs = s.devs.filter((d) => want.includes(d.id));
    const r = { done: 0, later: 0, busy: 0, offline: 0, skipped: want.length - devs.length, failed: 0, notRun: 0 };
    const groups = s.clients.map((c) => ({ c, l: devs.filter((d) => d.clientId === c.id) })).filter((g) => g.l.length);
    if (later) for (const g of groups) await this.plan(user, action, g.c, g.l, s, ip, r);
    else await this.now(user, action as 'send' | 'reboot', groups, ip, r);
    this.snap = null;
    return r;
  }

  // Cette nuit : la tâche de nuit (clock.service.ts) régénère la configuration et la fait relire.
  // Le poste y trouve l'adresse de son logiciel et se met à jour s'il est en retard.
  private async plan(user: AuthUser, action: ParcAction, c: Cl, l: FleetDevice[], s: Snap, ip: string, r: { done: number; skipped: number; failed: number }) {
    const ok = action === 'update' ? l.filter((d) => s.verdicts.get(d.id)!.fw) : l;
    r.skipped += l.length - ok.length;
    if (!ok.length) return;
    const after = { postes: ok.map((d) => d.mac || d.id), ...(action === 'update' ? { versions: [...new Set(ok.map((d) => s.verdicts.get(d.id)!.fw))] } : {}) };
    const line = { actorId: user.id, actorName: user.name, action: NAMES[action], target: `${ok.length} poste(s)`, clientId: c.id, ip };
    try {
      const cur = await this.prisma.client.findUnique({ where: { id: c.id }, select: { meta: true } });
      const meta = (cur?.meta ?? {}) as Record<string, unknown>;
      const was = Array.isArray(meta.pendingSync) ? meta.pendingSync.map(String) : [];
      const next = was.includes('*') ? ['*'] : [...new Set([...was, ...ok.map((d) => d.id)])];
      await this.prisma.client.update({ where: { id: c.id }, data: { meta: { ...meta, pendingSync: next } } as any });
      r.done += ok.length;
      await this.audit.log({ ...line, after });
    } catch (e) { r.failed += ok.length; await this.audit.log({ ...line, ok: false, after: { erreur: (e as Error).message } }); }
  }

  private async now(user: AuthUser, action: 'send' | 'reboot', groups: { c: Cl; l: FleetDevice[] }[], ip: string, r: { done: number; later: number; busy: number; offline: number; failed: number; notRun: number }) {
    let row = 0, stop = false;
    const out = new Map(groups.map((g) => [g.c.id, { envoyes: [] as string[], horsLigne: 0, enCommunication: 0, echecs: [] as string[], nonFaits: 0 }]));
    await pool(LANES, groups.flatMap((g) => g.l.map((d) => ({ d, t: g.c.wazoTenantUuid }))), async ({ d, t }) => {
      const o = out.get(d.clientId)!, name = d.mac || d.id;
      if (stop) { r.notRun++; o.nonFaits++; return; }
      if (isBusy(d)) { r.busy++; o.enCommunication++; return; }
      const off = isDown(d);
      if (off && action === 'reboot') { r.offline++; o.horsLigne++; return; }
      try {
        if (action === 'reboot') await this.reboot(d);
        else {
          await this.wazo.provd('POST', '/dev_mgr/reconfigure', { id: d.id });
          if (!off) await this.wazo.get(`/confd/1.1/devices/${d.id}/synchronize`, t); // noté par SyncTrackerService
        }
        row = 0;
        if (off) { r.later++; o.horsLigne++; } else { r.done++; o.envoyes.push(name); }
      } catch { r.failed++; o.echecs.push(name); if (++row >= FAILS) stop = true; }
    });
    for (const g of groups) {
      const o = out.get(g.c.id)!;
      await this.audit.log({ actorId: user.id, actorName: user.name, action: NAMES[action], target: `${g.l.length} poste(s)`, clientId: g.c.id, ip, ok: !o.echecs.length && !o.nonFaits, after: o });
    }
  }

  // Même demande que les greffons de Wazo (NOTIFY check-sync par le compte SIP du poste),
  // avec reboot=true : le poste redémarre même si sa configuration n'a pas changé.
  private async reboot(d: FleetDevice) {
    const peer = d.lines.find((l) => l.name && l.state && l.state !== 'Unavailable')?.name;
    if (!peer) throw new Error('Aucun compte enregistré');
    const res = await this.wazo.post<any[]>('/amid/1.0/action/PJSIPNotify', { Endpoint: peer, Variable: ['Event=check-sync;reboot=true'] });
    if (Array.isArray(res) && res.some((x) => x?.Response === 'Error')) throw new Error('Asterisk a refusé la demande');
  }
}
