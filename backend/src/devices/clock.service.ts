import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import { num } from '../settings/store';
import { cfgId, editableDevice } from './devices.service';
import { ensureClientCfg, withClientParent } from './provd-chain';
import { clockRaw, describe, LOCALE, nightlyOn, ntpServer, parisNow, sameClock, withClock, type Zone, zoneById, zoneOf, ZONES } from './clock';

// Heure des postes d'un client : fuseau réglable par client (Europe/Paris par défaut),
// appliqué à chaque poste dans sa configuration wazo-provd « telora-<poste> ».
// - À la préparation et à l'attribution d'un poste : posé avec son mot de passe (DevicesService.secure).
// - Bouton « Mettre les postes à l'heure » : tous les postes du client, puis resynchronisation.
// - Chaque nuit (3 h, réglable dans Admin) : les postes dont le réglage n'est pas le bon (marque connue
//   depuis, ancien poste, fuseau changé) sont corrigés et resynchronisés. Jamais en
//   journée : une resynchronisation peut couper un appel.

type Dev = { id: string; mac?: string; vendor?: string; plugin?: string; model?: string; status?: string; template_id?: string };
type Result = 'same' | 'written' | 'skipped';
const SYSTEM = 'Telora (automatique)';

@Injectable()
export class ClockService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Heure des postes');
  private timer?: ReturnType<typeof setInterval>;
  private lastNight = '';
  private running = false;
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService, private clients: ClientsService) {}

  onModuleInit() {
    this.timer = setInterval(() => nightlyOn() && this.nightly().catch((e) => this.log.warn(`Tâche de nuit : ${(e as Error).message}`)), 10 * 60_000);
    this.timer.unref?.();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private devices = async (t: string) => ((await this.wazo.get<{ items: Dev[] }>('/confd/1.1/devices', t))?.items ?? []);
  // Régénère le fichier de configuration du poste (provd) avant de le faire relire.
  private sync = async (t: string, id: string) => {
    await this.wazo.provd('POST', '/dev_mgr/reconfigure', { id }).catch(() => undefined);
    return this.wazo.get(`/confd/1.1/devices/${id}/synchronize`, t);
  };

  // Pose le réglage d'heure d'un poste. Ne réécrit rien s'il est déjà bon.
  async applyDevice(t: string, zone: Zone, d: Dev): Promise<Result> {
    if (!/^[0-9a-f]{32}$/.test(d?.id ?? '') || d.status === 'autoprov') return 'skipped';
    const want = clockRaw(zone, d);
    const id = cfgId(d.id); const own = d.template_id === id;
    const cur = (await this.wazo.provd<any>('GET', `/cfg_mgr/configs/${id}`).catch(() => null))?.config;
    if (own && cur && sameClock(cur.raw_config, want)) return 'same';
    const cli = await ensureClientCfg(this.wazo, t);
    if (cur) await this.wazo.provd('PUT', `/cfg_mgr/configs/${id}`, { config: { ...cur, parent_ids: withClientParent(cur.parent_ids, cli), raw_config: withClock(cur.raw_config, want) } });
    else {
      // Pas encore de configuration propre : on la crée avec seulement l'heure. Le mot de passe
      // reste celui du modèle actuel du poste, gardé en parent derrière la configuration du client.
      const parent = d.template_id && d.template_id !== id ? [d.template_id] : [];
      await this.wazo.provd('POST', '/cfg_mgr/configs', { config: { id, label: `Telora ${d.mac ?? d.id}`, X_type: 'device', parent_ids: withClientParent(parent, cli), raw_config: want, deletable: true } });
    }
    if (!own) await this.wazo.put(`/confd/1.1/devices/${d.id}`, { ...editableDevice(d), template_id: id }, t);
    return 'written';
  }

  // Tous les postes d'un client. sync : 'all' (bouton, on remet tout le monde à l'heure)
  // ou 'changed' (tâche de nuit, seulement ceux qui ont changé). ko : réglage écrit, mais le poste
  // ne l'a pas relu. La nuit suivante il serait vu comme déjà bon : l'appelant le met en attente.
  private async applyTenant(t: string, zone: Zone, sync: 'all' | 'changed') {
    const ko: string[] = [];
    const r = { postes: 0, corriges: 0, dejaBons: 0, echecs: 0 };
    for (const d of await this.devices(t)) {
      let res: Result;
      try { res = await this.applyDevice(t, zone, d); }
      catch (e) { r.echecs++; this.log.warn(`Poste ${d.mac ?? d.id} : ${(e as Error).message}`); continue; }
      if (res === 'skipped') continue;
      r.postes++;
      if (sync === 'all' || res === 'written') {
        try { await this.sync(t, d.id); }
        catch (e) { r.echecs++; ko.push(d.id); this.log.warn(`Poste ${d.mac ?? d.id}, heure non relue : ${(e as Error).message}`); continue; }
      }
      if (res === 'written') r.corriges++; else r.dejaBons++;
    }
    return { r, ko };
  }
  // Ajoute des postes à ceux que la tâche de nuit doit renvoyer (voir pending). Rend le meta à jour.
  private async later(clientId: string, ids: string[]) {
    const meta = ((await this.prisma.client.findUnique({ where: { id: clientId }, select: { meta: true } }))?.meta ?? {}) as Record<string, unknown>;
    const cur = Array.isArray(meta.pendingSync) ? meta.pendingSync.map(String) : [];
    const next = { ...meta, pendingSync: cur.includes('*') ? cur : [...new Set([...cur, ...ids])] };
    await this.prisma.client.update({ where: { id: clientId }, data: { meta: next } as any });
    return next;
  }

  private async ctx(user: AuthUser, id: string) {
    const c = (await this.clients.get(user, id)) as any;
    return { id: c.id as string, t: c.wazoTenantUuid as string, zone: zoneOf(c.meta), meta: (c.meta ?? {}) as Record<string, unknown> };
  }
  private async trace(user: AuthUser, clientId: string, ip: string, action: string, target: string, fn: () => Promise<any>, before?: unknown) {
    try { const out = await fn(); await this.audit.log({ actorId: user.id, actorName: user.name, action, target, clientId, ip, before, after: out }); return out; }
    catch (e) { await this.audit.log({ actorId: user.id, actorName: user.name, action, target, clientId, ip, ok: false, after: { erreur: (e as Error).message } }); throw e; }
  }

  async summary(user: AuthUser, id: string) {
    const x = await this.ctx(user, id);
    const { utc, dst } = describe(x.zone, {});
    return { zone: x.zone.id, label: x.zone.l, utc, dst, ntp: ntpServer(), locale: LOCALE, zones: ZONES.map((z) => ({ id: z.id, l: z.l })) };
  }

  // Bouton « Mettre les postes à l'heure » : rattrapage des postes déjà installés.
  async applyClient(user: AuthUser, id: string, ip: string) {
    const x = await this.ctx(user, id);
    const r = await this.trace(user, x.id, ip, 'Heure des postes appliquée', `${x.zone.l} (${x.zone.id}), serveur de temps ${ntpServer()}`, async () => {
      const a = await this.applyTenant(x.t, x.zone, 'all'); if (a.ko.length) await this.later(x.id, a.ko); return a.r;
    });
    return { zone: x.zone.id, ...r };
  }

  async setZone(user: AuthUser, id: string, zoneId: string, ip: string) {
    const zone = zoneById(zoneId); if (!zone) throw new BadRequestException('Fuseau horaire inconnu');
    const x = await this.ctx(user, id);
    if (zone.id !== x.zone.id) {
      const meta = { ...x.meta, timezone: zone.id };
      await this.trace(user, x.id, ip, 'Fuseau horaire des postes changé', zone.l, () => this.prisma.client.update({ where: { id: x.id }, data: { meta } as any }).then(() => ({ fuseau: zone.id })), { fuseau: x.zone.id });
    }
    return this.applyClient(user, id, ip);
  }

  // Fiche d'un poste : le fuseau voulu et s'il est bien posé dans sa configuration.
  async device(user: AuthUser, id: string, deviceId: string) {
    if (!/^[0-9a-f]{32}$/.test(deviceId)) throw new NotFoundException();
    const x = await this.ctx(user, id);
    const d = await this.wazo.get<Dev>(`/confd/1.1/devices/${deviceId}`, x.t).catch(() => { throw new NotFoundException('Poste introuvable'); });
    const own = d.template_id === cfgId(deviceId);
    const cur = own ? (await this.wazo.provd<any>('GET', `/cfg_mgr/configs/${cfgId(deviceId)}`).catch(() => null))?.config : null;
    return { zone: x.zone.id, label: x.zone.l, ntp: ntpServer(), applied: !!cur && sameClock(cur.raw_config, clockRaw(x.zone, d)), ...describe(x.zone, d) };
  }

  // Tâche de nuit : vers 3 h à Paris, une fois par nuit.
  async nightly(now = new Date()) {
    const p = parisNow(now);
    if (p.hour !== num('clock.hour') || this.lastNight === p.day || this.running) return null;
    this.lastNight = p.day; this.running = true;
    try { return await this.reconcileAll(); } finally { this.running = false; }
  }
  async reconcileAll() {
    const clients = await this.prisma.client.findMany({ select: { id: true, wazoTenantUuid: true, meta: true } });
    let total = 0;
    for (const c of clients) {
      const zone = zoneOf(c.meta);
      const a = await this.applyTenant(c.wazoTenantUuid, zone, 'changed').catch((e) => { this.log.warn(`Client ${c.id} : ${(e as Error).message}`); return null; });
      const r = a?.r;
      if (r && (r.corriges || r.echecs)) {
        total += r.corriges;
        await this.audit.log({ actorId: null, actorName: SYSTEM, action: 'Heure des postes corrigée (nuit)', target: `${zone.l} (${zone.id})`, clientId: c.id, ok: r.echecs === 0, after: r });
      }
      // Un nouvel essai part tout de suite ; s'il échoue encore, le poste attend la nuit suivante.
      const meta = a?.ko.length ? await this.later(c.id, a.ko).catch((e) => { this.log.warn(`Client ${c.id} : ${(e as Error).message}`); return c.meta; }) : c.meta;
      await this.pending({ ...c, meta }).catch((e) => this.log.warn(`Client ${c.id}, réglages en attente : ${(e as Error).message}`));
    }
    if (total) this.log.log(`${total} poste(s) remis à l'heure`);
    return total;
  }

  // Réglages des postes enregistrés « pour cette nuit » (SettingsService) : les postes
  // concernés relisent leur configuration. Seuls ceux dont l'envoi a échoué restent dans la
  // liste, pour la nuit suivante ; un poste retiré du client en sort.
  async pending(c: { id: string; wazoTenantUuid: string; meta: unknown }) {
    const meta = (c.meta ?? {}) as Record<string, unknown>;
    const want = Array.isArray(meta.pendingSync) ? (meta.pendingSync as unknown[]).map(String) : [];
    if (!want.length) return 0;
    const all = want.includes('*');
    const devs = (await this.devices(c.wazoTenantUuid)).filter((d) => d.status !== 'autoprov' && (all || want.includes(d.id)));
    let ok = 0; const ko: Dev[] = [];
    for (const d of devs) await this.sync(c.wazoTenantUuid, d.id).then(() => ok++, (e) => { ko.push(d); this.log.warn(`Poste ${d.mac ?? d.id}, envoi de nuit : ${(e as Error).message}`); });
    // Relu juste avant d'écrire : les envois durent, et un réglage enregistré entre-temps ne doit pas être perdu.
    const now = ((await this.prisma.client.findUnique({ where: { id: c.id }, select: { meta: true } }))?.meta ?? {}) as Record<string, unknown>;
    const { pendingSync, ...rest } = now;
    const added = (Array.isArray(pendingSync) ? pendingSync.map(String) : []).filter((x) => !want.includes(x));
    const next = added.includes('*') ? ['*'] : [...new Set([...added, ...ko.map((d) => d.id)])];
    await this.prisma.client.update({ where: { id: c.id }, data: { meta: next.length ? { ...rest, pendingSync: next } : rest } as any });
    await this.audit.log({ actorId: null, actorName: SYSTEM, action: 'Réglages des postes envoyés (nuit)', target: `${ok} poste(s)${ko.length ? `, ${ko.length} en échec à renvoyer la nuit suivante` : ''}`, clientId: c.id, ok: !ko.length, after: { envoyes: ok, echecs: ko.length, ...(ko.length ? { postes: ko.map((d) => d.mac ?? d.id) } : {}) } });
    return ok;
  }
}
