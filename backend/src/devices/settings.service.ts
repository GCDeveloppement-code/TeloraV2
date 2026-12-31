import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import { cfgId } from './devices.service';
import { ClockService } from './clock.service';
import { deviceInfo } from './models.catalog';
import { brandOf, zoneOf } from './clock';
import { reloadView } from './reload-state';
import { ensureClientCfg, withClientParent } from './provd-chain';
import { WALL_NONE, wallFile, wallId, wallSize } from './wallpapers';
import { applyLevel, catalog, checkEffective, checkRaw, checkValues, diff, readLevel, type Family, type Row, type Values } from './phone-settings';

// Réglages des postes d'un client (comptes GC) : un niveau commun au client et un
// niveau propre à chaque poste, rangés dans les configurations wazo-provd
// (voir provd-chain.ts et phone-settings.ts). Rien n'est stocké dans Telora, sauf
// la liste des postes à resynchroniser la nuit.
//
// Appliquer : un poste ne lit sa configuration qu'à sa resynchronisation, qui le
// redémarre et coupe un appel en cours. D'où le choix « maintenant » ou « cette nuit »
// (tâche de nuit de l'heure des postes, vers 3 h).

export type Apply = 'now' | 'night';
export type SettingsInput = { set?: Record<string, unknown>; raw?: unknown; apply: Apply };
type Dev = { id: string; mac?: string; vendor?: string; plugin?: string; model?: string; version?: string; ip?: string; status?: string; template_id?: string };
export type PhoneChoice = { phone: string | null; ring?: string; wall?: string; apply: Apply };
type Ctx = { id: string; t: string; user: AuthUser; ip: string; meta: Record<string, unknown> };

const bad = (fn: () => any) => { try { return fn(); } catch (e) { throw new BadRequestException((e as Error).message); } };

const famOf = (d: Dev): Family => (deviceInfo(d).dect ? 'sansfil' : 'fixe');

@Injectable()
export class SettingsService {
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService, private clients: ClientsService, private clock: ClockService) {}

  private gc(u: AuthUser) { if (u.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC'); }
  private async ctx(user: AuthUser, id: string, ip = ''): Promise<Ctx> {
    this.gc(user);
    return this.open(user, id, ip);
  }
  private async open(user: AuthUser, id: string, ip = ''): Promise<Ctx> {
    const c = (await this.clients.get(user, id)) as any;
    return { id: c.id, t: c.wazoTenantUuid, user, ip, meta: (c.meta ?? {}) as Record<string, unknown> };
  }
  // after : valeur ou fonction, évaluée une fois l'action faite.
  private async trace(x: Ctx, action: string, target: string, fn: () => Promise<unknown>, after: unknown) {
    try { await fn(); await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.id, ip: x.ip, after: typeof after === 'function' ? after() : after }); }
    catch (e) { await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.id, ip: x.ip, ok: false, after: { erreur: (e as Error).message } }); throw e; }
  }
  private cfg = async (id: string) => (await this.wazo.provd<any>('GET', `/cfg_mgr/configs/${id}`).catch(() => null))?.config ?? null;
  private devices = async (t: string) => ((await this.wazo.get<{ items: Dev[] }>('/confd/1.1/devices', t))?.items ?? []).filter((d) => /^[0-9a-f]{32}$/.test(d.id ?? '') && d.status !== 'autoprov');
  private pendingList = (x: Ctx) => (Array.isArray(x.meta.pendingSync) ? (x.meta.pendingSync as unknown[]).map(String) : []);
  private async addPending(x: Ctx, ids: string[]) {
    const cur = this.pendingList(x);
    const next = cur.includes('*') || ids.includes('*') ? ['*'] : [...new Set([...cur, ...ids])];
    await this.prisma.client.update({ where: { id: x.id }, data: { meta: { ...x.meta, pendingSync: next } } as any });
  }
  // Envoi réel au poste : provd régénère d'abord le fichier de configuration du poste
  // (reconfigure), puis Wazo envoie le SIP NOTIFY check-sync (synchronize) qui le fait
  // relire. Sans le premier temps, le poste relirait l'ancien fichier.
  // Persisté en base (DeviceSync) : l'état survit à un redémarrage du serveur.
  private remember = async (x: Ctx, id: string, state: 'envoye' | 'echec', err?: string) => {
    const data = { clientId: x.id, state, err: err ?? null, at: new Date() }; // lastFetchAt est gardé : on compare à « at »
    try { await (this.prisma as any).deviceSync.upsert({ where: { deviceId: id }, create: { deviceId: id, ...data }, update: data }); }
    catch (e) { /* l'état est informatif : ne bloque jamais l'envoi */ }
  };
  private sync = async (x: Ctx, id: string) => {
    try {
      await this.wazo.provd('POST', '/dev_mgr/reconfigure', { id });
      await this.wazo.get(`/confd/1.1/devices/${id}/synchronize`, x.t);
      await this.remember(x, id, 'envoye');
      return true;
    } catch (e) { await this.remember(x, id, 'echec', (e as Error).message.slice(0, 160)); return false; }
  };
  // État d'envoi d'un poste : en attente (cette nuit), envoyé, échec ou rien.
  async syncState(user: AuthUser, id: string, deviceId: string) {
    const x = await this.ctx(user, id);
    const s = await (this.prisma as any).deviceSync.findUnique({ where: { deviceId } }).catch(() => null);
    const pending = this.pendingList(x).some((p) => p === '*' || p === deviceId);
    return { state: pending ? 'attente' : reloadView(s), at: s?.at ? new Date(s.at).getTime() : null, err: s?.err ?? null, fetchedAt: s?.lastFetchAt ? new Date(s.lastFetchAt).getTime() : null };
  }

  catalog() { return catalog(); }

  // ===== Niveau client =====
  async client(user: AuthUser, id: string) {
    const x = await this.ctx(user, id);
    const cli = await ensureClientCfg(this.wazo, x.t);
    const devs = await this.devices(x.t);
    return { ...readLevel((await this.cfg(cli))?.raw_config), pending: this.pendingList(x).includes('*'), devices: devs.length, fams: [...new Set(devs.map(famOf))],
      brands: [...new Set(devs.map((d) => brandOf(d)))] };
  }

  async saveClient(user: AuthUser, id: string, b: SettingsInput, ip: string) {
    const x = await this.ctx(user, id, ip);
    const set: Values = bad(() => checkValues(b.set ?? {})); const raw: Row[] = bad(() => checkRaw(b.raw));
    bad(() => checkEffective(set));
    const cli = await ensureClientCfg(this.wazo, x.t);
    const cur = await this.cfg(cli);
    if (!cur) throw new BadRequestException('Configuration du client introuvable dans Wazo');
    const before = readLevel(cur.raw_config);
    const changes = diff(before, { set, raw });
    let r = { postes: 0, envoyes: 0, echecs: 0 };
    await this.trace(x, 'Réglages des postes du client modifiés', b.apply === 'now' ? 'appliqués maintenant' : 'appliqués cette nuit', async () => {
      await this.wazo.provd('PUT', `/cfg_mgr/configs/${cli}`, { config: { ...cur, raw_config: applyLevel(cur.raw_config, 'client', set, raw) } });
      r = await this.attachAll(x, cli, b.apply);
      if (b.apply === 'night') await this.addPending(x, ['*']);
    }, () => ({ changements: changes, ...r }));
    return { ...(await this.client(user, id)), ...r, states: Object.fromEntries(((await (this.prisma as any).deviceSync.findMany({ where: { clientId: x.id } }).catch(() => [])) as any[]).map((d) => [d.deviceId, { state: reloadView(d), at: new Date(d.at).getTime(), err: d.err ?? undefined }])) };
  }

  // Chaque poste du client hérite de la configuration du client : une configuration
  // propre est créée si besoin (avec l'heure), et d'anciennes valeurs posées
  // automatiquement (langue) sont retirées pour ne pas masquer celles du client.
  private async attachAll(x: Ctx, cli: string, apply: Apply) {
    const r = { postes: 0, envoyes: 0, echecs: 0 };
    const zone = zoneOf(x.meta);
    for (const d of await this.devices(x.t)) {
      try {
        await this.clock.applyDevice(x.t, zone, d);
        const own = await this.cfg(cfgId(d.id));
        if (own) {
          const lv = readLevel(own.raw_config);
          const next = { ...own, parent_ids: withClientParent(own.parent_ids, cli), raw_config: applyLevel(own.raw_config, 'device', lv.set, lv.raw) };
          if (JSON.stringify(next) !== JSON.stringify(own)) await this.wazo.provd('PUT', `/cfg_mgr/configs/${own.id}`, { config: next });
        }
        r.postes++;
        if (apply === 'now') { if (await this.sync(x, d.id)) r.envoyes++; else r.echecs++; }
      } catch { r.echecs++; }
    }
    return r;
  }

  // ===== Espace client : sonnerie et fond d'écran, rien d'autre =====
  // Un téléphone par ligne de la liste, avec les personnes qui s'en servent.
  async phones(user: AuthUser, id: string) {
    const x = await this.open(user, id);
    const [devs, lines, cli] = await Promise.all([this.devices(x.t), this.wazo.get<{ items: any[] }>('/confd/1.1/lines?recurse=false', x.t), ensureClientCfg(this.wazo, x.t)]);
    const common = readLevel((await this.cfg(cli))?.raw_config).set, pending = this.pendingList(x);
    const list = await this.each(devs, async (d) => {
      const on = lines.items.filter((l) => l.device_id === d.id);
      if (!on.length) return null;
      const own = d.template_id === cfgId(d.id) ? readLevel((await this.cfg(cfgId(d.id)))?.raw_config).set : {};
      const kind = famOf(d) === 'sansfil' ? 'sansfil' as const : brandOf(d) === 'yealink' ? 'fixe' as const : 'autre' as const;
      const who = on.map((l) => ({ name: l.users?.[0] ? `${l.users[0].firstname ?? ''} ${l.users[0].lastname ?? ''}`.trim() : '', ext: String(l.extensions?.[0]?.exten ?? '') }));
      return { id: d.id, who, kind, model: deviceInfo(d).name, ring: own.y_ring ?? common.y_ring ?? '', wall: wallSize(d) ? wallId(own.y_wall ?? common.y_wall ?? WALL_NONE) : null, pending: pending.includes('*') || pending.includes(d.id) };
    });
    return list.filter((p) => p !== null).sort((a, b) => a.who[0].ext.localeCompare(b.who[0].ext, 'fr', { numeric: true }));
  }

  // phone null : tous les téléphones fixes. La sonnerie devient alors celle du client (un poste
  // ajouté plus tard l'aura) ; le fond, à la taille de chaque écran, reste propre à chaque poste.
  async choosePhones(user: AuthUser, id: string, b: PhoneChoice, ip: string) {
    const x = await this.open(user, id, ip), all = b.phone === null;
    const devs = (await this.devices(x.t)).filter((d) => famOf(d) === 'fixe' && brandOf(d) === 'yealink' && (all || d.id === b.phone));
    if (!devs.length) throw new NotFoundException('Poste introuvable');
    if (b.ring !== undefined) bad(() => checkValues({ y_ring: b.ring }));
    const r = { postes: 0, envoyes: 0, echecs: 0 }, later: string[] = [];
    await this.trace(x, 'Sonnerie ou fond d’écran choisi par le client', all ? 'tous les téléphones' : `${deviceInfo(devs[0]).name} ${devs[0].mac ?? ''}`.trim(), async () => {
      const cli = await ensureClientCfg(this.wazo, x.t);
      if (all && b.ring !== undefined) {
        const cur = await this.cfg(cli);
        if (!cur) throw new BadRequestException('Configuration du client introuvable dans Wazo');
        const lv = readLevel(cur.raw_config);
        await this.wazo.provd('PUT', `/cfg_mgr/configs/${cli}`, { config: { ...cur, raw_config: applyLevel(cur.raw_config, 'client', { ...lv.set, y_ring: b.ring }, lv.raw) } });
      }
      await this.each(devs, async (d) => {
        const size = b.wall === undefined ? null : wallSize(d);
        if (b.ring === undefined && !size) return;
        try {
          await this.clock.applyDevice(x.t, zoneOf(x.meta), d);
          const own = await this.cfg(cfgId(d.id));
          if (!own) throw new Error('configuration du poste introuvable');
          const lv = readLevel(own.raw_config), set = { ...lv.set };
          if (b.ring !== undefined) { if (all) delete set.y_ring; else set.y_ring = b.ring; }
          if (size) set.y_wall = wallFile(b.wall!, size);
          await this.wazo.provd('PUT', `/cfg_mgr/configs/${own.id}`, { config: { ...own, parent_ids: withClientParent(own.parent_ids, cli), raw_config: applyLevel(own.raw_config, 'device', set, lv.raw) } });
          r.postes++;
          if (b.apply === 'night') later.push(d.id); else if (await this.sync(x, d.id)) r.envoyes++; else r.echecs++;
        } catch (e) { if (!all) throw e; r.echecs++; }
      });
      // Client relu : la liste de la nuit a pu changer pendant l'écriture des configurations.
      if (later.length) await this.addPending(await this.open(user, id, ip), later);
    }, () => ({ ...(b.ring === undefined ? {} : { sonnerie: b.ring }), ...(b.wall === undefined ? {} : { fond: b.wall }), application: b.apply === 'now' ? 'maintenant' : 'cette nuit', ...r }));
    return r;
  }
  // Cinq postes à la fois : un gros client répond avant la limite d'Apache.
  private async each<A, B>(l: A[], f: (a: A) => Promise<B>): Promise<B[]> {
    const out: B[] = [];
    for (let i = 0; i < l.length; i += 5) out.push(...await Promise.all(l.slice(i, i + 5).map(f)));
    return out;
  }

  // ===== Niveau poste =====
  private async device(x: Ctx, deviceId: string) {
    if (!/^[0-9a-f]{32}$/.test(deviceId)) throw new NotFoundException();
    return this.wazo.get<Dev>(`/confd/1.1/devices/${deviceId}`, x.t).catch(() => { throw new NotFoundException('Poste introuvable'); });
  }

  async deviceSettings(user: AuthUser, id: string, deviceId: string) {
    const x = await this.ctx(user, id);
    const d = await this.device(x, deviceId);
    const cli = await ensureClientCfg(this.wazo, x.t);
    const own = d.template_id === cfgId(deviceId) ? await this.cfg(cfgId(deviceId)) : null;
    return {
      client: readLevel((await this.cfg(cli))?.raw_config), own: readLevel(own?.raw_config), brand: brandOf(d), fam: famOf(d),
      model: `${d.vendor ?? ''} ${d.model ?? ''}`.trim(), version: d.version ?? '', mac: d.mac ?? '', ip: d.ip ?? '',
      waiting: d.status === 'autoprov', pending: this.pendingList(x).some((p) => p === '*' || p === deviceId),
    };
  }

  async saveDevice(user: AuthUser, id: string, deviceId: string, b: SettingsInput, ip: string) {
    const x = await this.ctx(user, id, ip);
    const d = await this.device(x, deviceId);
    if (d.status === 'autoprov') throw new BadRequestException('Poste en attente : attribue-le d’abord à une ligne');
    const set: Values = bad(() => checkValues(b.set ?? {})); const raw: Row[] = bad(() => checkRaw(b.raw));
    const cli = await ensureClientCfg(this.wazo, x.t);
    const client = readLevel((await this.cfg(cli))?.raw_config);
    bad(() => checkEffective({ ...client.set, ...set }));
    const label = `${`${d.vendor ?? ''} ${d.model ?? ''}`.trim() || 'Poste'} ${d.mac ?? deviceId}`;
    const before = readLevel((d.template_id === cfgId(deviceId) ? await this.cfg(cfgId(deviceId)) : null)?.raw_config);
    let sent = false;
    await this.trace(x, 'Réglages du poste modifiés', label, async () => {
      // Configuration propre au poste, créée avec l'heure si le poste n'en a pas encore.
      await this.clock.applyDevice(x.t, zoneOf(x.meta), d);
      const own = await this.cfg(cfgId(deviceId));
      if (!own) throw new BadRequestException('Configuration du poste introuvable dans Wazo');
      await this.wazo.provd('PUT', `/cfg_mgr/configs/${own.id}`, { config: { ...own, parent_ids: withClientParent(own.parent_ids, cli), raw_config: applyLevel(own.raw_config, 'device', set, raw) } });
      if (b.apply === 'now') sent = await this.sync(x, deviceId);
      else await this.addPending(x, [deviceId]);
    }, { changements: diff(before, { set, raw }), application: b.apply === 'now' ? 'maintenant' : 'cette nuit' });
    return { ...(await this.deviceSettings(user, id, deviceId)), sent, sync: await this.syncState(user, id, deviceId) };
  }
}
