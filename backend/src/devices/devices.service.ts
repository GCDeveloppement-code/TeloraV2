import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { ClientsService } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import { provisioningKey } from './tenant-net';
import { clockRaw, withClock, zoneOf } from './clock';
import { effectiveCreds, ensureClientCfg, withClientParent } from './provd-chain';
import { deviceInfo, modelById, modelLabel, phoneInfo } from './models.catalog';
import { checkDect, dectCfg, isDm, readDect } from './dect';
import { applySlot, capacity, planSlot, refuseRole } from './line-slots';
import { applyLevel, DECT, EXTRA, META, readLevel, STD_KEYS } from './phone-settings';
import { RpsService } from '../rps/rps.service';

// Maintenance des postes physiques.
// - Mot de passe d'administration propre à chaque poste : une configuration
//   wazo-provd « telora-<poste> » (type device) porte les identifiants, et le
//   poste l'utilise comme modèle (template_id). confd ne la réécrit jamais, et
//   Wazo l'envoie au poste à chaque provisioning.
// - Le mot de passe n'est stocké nulle part dans Telora : il est relu dans Wazo,
//   seulement par un compte GC, après un code de double authentification frais,
//   et chaque consultation est tracée.
// - Préparation depuis le stock : le poste est déclaré dans Wazo par son adresse
//   MAC (et son numéro de série) avant d'être branché ; à son premier contact
//   avec le serveur de provisioning, il reçoit directement sa ligne.

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export const genPassword = (n = 16) => Array.from({ length: n }, () => ALPHA[randomInt(ALPHA.length)]).join('');
export const cfgId = (deviceId: string) => `telora-${deviceId}`;
export function normMac(m: string) {
  const h = m.toLowerCase().replace(/[^0-9a-f]/g, '');
  if (h.length !== 12) throw new BadRequestException('Adresse MAC invalide : 12 caractères hexadécimaux attendus (ex. 80:5E:C0:55:08:0D)');
  return h.match(/../g)!.join(':');
}
// Champs d'un poste que confd accepte en écriture (PUT /devices/<id>).
export function editableDevice(d: any) {
  const o: any = {};
  for (const k of ['ip', 'mac', 'sn', 'plugin', 'vendor', 'model', 'version', 'description', 'options']) if (d[k] !== undefined && d[k] !== null) o[k] = d[k];
  return o;
}
type Ctx = { id: string; t: string; user: AuthUser; ip: string; meta?: unknown };

@Injectable()
export class DevicesService {
  constructor(private wazo: WazoService, private audit: AuditService, private auth: AuthService, private clients: ClientsService, @Optional() private rps?: RpsService) {}

  private gc(u: AuthUser) { if (u.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC'); }
  private async ctx(user: AuthUser, id: string, ip = ''): Promise<Ctx> {
    const c = (await this.clients.get(user, id)) as any;
    return { id: c.id, t: c.wazoTenantUuid, user, ip, meta: c.meta };
  }
  // Le poste doit appartenir au tenant du client : sinon 404, comme pour tout hors périmètre.
  private async device(x: Ctx, deviceId: string) {
    if (!/^[0-9a-f]{32}$/.test(deviceId)) throw new NotFoundException();
    return this.wazo.get<any>(`/confd/1.1/devices/${deviceId}`, x.t).catch(() => { throw new NotFoundException('Poste introuvable'); });
  }
  private log(x: Ctx, action: string, target: string, after?: unknown) {
    return this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.id, ip: x.ip, after });
  }

  // Adresse à donner aux postes (option DHCP 66, interface web du poste, service de redirection du fabricant).
  // Elle contient la clé du client : un poste qui s'en sert arrive chez ce client, et
  // sans elle le serveur ne donne rien. La clé est créée au premier besoin.
  async provisioning(user: AuthUser, id: string) {
    const x = await this.ctx(user, id);
    const n = await this.wazo.get<any>('/confd/1.1/provisioning/networking', x.t);
    const host = (n?.provision_http_base_url || (n?.provision_host ? `http://${n.provision_host}:${n.provision_http_port ?? 8667}` : '')).replace(/\/+$/, '');
    if (!host) return { url: '', ready: false, keyed: false, strict: false };
    const key = await provisioningKey(this.wazo, x.t);
    const strict = (await this.wazo.provd<any>('GET', '/configure/http_auth_strategy').catch(() => null))?.param?.value === 'url_key';
    return { url: key ? `${host}/${key}/` : host, ready: true, keyed: !!key, strict };
  }

  // Un poste encore « en attente » (compte autoprov partagé, derrière le routeur du client)
  // ne peut pas être prévenu par son adresse IP seule : plusieurs postes partagent
  // l'adresse publique du site. On prévient chaque contact autoprov venu de cette adresse ;
  // ce sont tous des postes pas encore attribués, qui relisent simplement leur configuration.
  async autoprovState(deviceId: string): Promise<{ peer: string; ip: string } | null> {
    const d = (await this.wazo.provd<any>('GET', `/dev_mgr/devices/${deviceId}`).catch(() => null))?.device;
    const peer = d?.remote_state_sip_username ?? '';
    return /^ap[A-Za-z0-9]{8}$/.test(peer) && d?.ip ? { peer, ip: d.ip } : null;
  }
  async wakeAutoprov(st: { peer: string; ip: string } | null): Promise<number> {
    if (!st) return 0;
    const events = await this.wazo.post<any[]>('/amid/1.0/action/PJSIPShowContacts', {}).catch(() => []);
    const host = (u: string) => u.replace(/^sips?:/, '').split(';')[0].split('@').pop()!.replace(/^\[|\](?=:|$)/g, '').replace(/:\d+$/, '');
    // Asterisk donne le contact sous la forme « <aor>;@<empreinte> » (pas de champ Aor).
    const aor = (e: any) => String(e.ObjectName ?? '').split(';@')[0] || e.Endpoint;
    const uris = (events ?? []).filter((e) => e.Event === 'ContactList' && aor(e) === st.peer && typeof e.Uri === 'string' && host(e.Uri) === st.ip).map((e) => e.Uri.split(';')[0]);
    let n = 0;
    for (const uri of uris) { await this.wazo.post('/amid/1.0/action/PJSIPNotify', { URI: uri, Variable: 'Event=check-sync' }).then(() => n++, () => undefined); }
    return n;
  }

  async access(user: AuthUser, id: string, deviceId: string) {
    this.gc(user);
    const x = await this.ctx(user, id); const d = await this.device(x, deviceId);
    return { secured: !!(await this.ownConfig(d, deviceId))?.raw_config?.admin_password, username: 'admin' };
  }
  // Configuration propre au poste, si le poste l'utilise. Elle peut ne porter que
  // l'heure (posée par ClockService) : le mot de passe reste alors celui du parent.
  private async ownConfig(d: any, deviceId: string) {
    if (d.template_id !== cfgId(deviceId)) return null;
    return (await this.wazo.provd<any>('GET', `/cfg_mgr/configs/${cfgId(deviceId)}`).catch(() => null))?.config ?? null;
  }

  // Donne au poste des identifiants qui n'appartiennent qu'à lui, puis le resynchronise.
  // internal : appel du serveur lui-même (attribution d'un poste), quel que soit le compte.
  async secure(user: AuthUser, id: string, deviceId: string, ip: string, silent = false, internal = false) {
    if (!internal) this.gc(user);
    const x = await this.ctx(user, id, ip); const d = await this.device(x, deviceId);
    const prev = await this.writeOwn(x, d, deviceId, { admin_username: 'admin', admin_password: genPassword(), user_username: 'user', user_password: genPassword() });
    if (!silent) await this.log(x, prev?.raw_config?.admin_password ? 'Mot de passe du poste changé' : 'Mot de passe propre au poste créé', `${d.model ?? 'Poste'} ${d.mac ?? deviceId}`);
    return { secured: true, username: 'admin' };
  }

  // Configuration provd propre au poste (identifiants + heure du client), posée comme
  // modèle du poste, puis resynchronisation. Renvoie la configuration d'avant, s'il y en avait une.
  private async writeOwn(x: Ctx, d: any, deviceId: string, creds: Record<string, string>, settings: Record<string, unknown> = {}) {
    // Sans clé pour ce client, Wazo refuse de configurer le poste quand la clé est exigée.
    await provisioningKey(this.wazo, x.t).catch(() => undefined);
    // Le poste reçoit aussi l'heure du client (fuseau, heure d'été, NTP) : voir clock.ts.
    const prev = (await this.wazo.provd<any>('GET', `/cfg_mgr/configs/${cfgId(deviceId)}`).catch(() => null))?.config;
    const raw = { ...withClock(prev?.raw_config, clockRaw(zoneOf(x.meta), d)), ...settings, ...creds };
    const cli = await ensureClientCfg(this.wazo, x.t);
    const parent = prev?.parent_ids?.length ? prev.parent_ids : d.template_id && d.template_id !== cfgId(deviceId) ? [d.template_id] : [];
    const config = { id: cfgId(deviceId), label: `Telora ${d.mac ?? deviceId}`, X_type: 'device', parent_ids: withClientParent(parent, cli), raw_config: raw, deletable: true };
    await this.wazo.provd(prev ? 'PUT' : 'POST', prev ? `/cfg_mgr/configs/${cfgId(deviceId)}` : '/cfg_mgr/configs', { config });
    if (d.template_id !== cfgId(deviceId)) await this.wazo.put(`/confd/1.1/devices/${deviceId}`, { ...editableDevice(d), template_id: cfgId(deviceId) }, x.t);
    await this.wazo.get(`/confd/1.1/devices/${deviceId}/synchronize`, x.t).catch(() => undefined);
    return prev ?? null;
  }

  // Lecture du mot de passe : GC, code frais, trace. Jamais stocké ni journalisé en clair.
  async reveal(user: AuthUser, id: string, deviceId: string, code: string, ip: string) {
    this.gc(user);
    const x = await this.ctx(user, id, ip); const d = await this.device(x, deviceId);
    await this.auth.confirmCode(user, code, ip, `mot de passe du poste ${d.mac ?? deviceId}`);
    const mine = await this.ownConfig(d, deviceId);
    const own = !!mine?.raw_config?.admin_password;
    // Sans mot de passe propre, c'est celui du premier modèle de la chaîne qui en a un
    // (client, puis Wazo).
    const raw = own ? mine.raw_config : await effectiveCreds(this.wazo, mine ? cfgId(deviceId) : d.template_id || 'defaultconfigdevice');
    await this.log(x, 'Mot de passe du poste consulté', `${d.model ?? 'Poste'} ${d.mac ?? deviceId}`);
    return { username: raw.admin_username || 'admin', password: raw.admin_password || 'admin', shared: !own };
  }

  // Préparation depuis le stock : MAC (+ numéro de série), et la ligne si on la connaît déjà.
  async prepare(user: AuthUser, id: string, b: { mac: string; sn?: string; model?: string; lineId?: number; handsets?: unknown[]; bases?: unknown[] }, ip: string) {
    this.gc(user);
    // Une base radio dépend de son DM, un combiné de sa borne : ni l'un ni l'autre ne se prépare.
    const known = b.model?.trim() ? modelById(b.model.trim()) : null;
    if (known?.role === 'base') throw new BadRequestException(`${modelLabel(known)} est une base radio : prépare le DECT Manager, il la gère`);
    if (known?.role === 'combine') throw new BadRequestException(`${modelLabel(known)} est un combiné : prépare la borne, il s’y appaire`);
    // Borne : combinés et bases vérifiés avant de créer quoi que ce soit dans Wazo.
    const borne = known?.role === 'borne' && (b.handsets?.length || b.bases?.length) ? { handsets: b.handsets ?? [], bases: b.bases ?? [] } : null;
    if (borne) checkDect(phoneInfo(modelLabel(known!)), borne);
    const x = await this.ctx(user, id, ip); const mac = normMac(b.mac);
    const exist = (await this.wazo.get<any>(`/confd/1.1/devices?search=${encodeURIComponent(mac)}&recurse=true`, x.t).catch(() => null))?.items?.find((d: any) => d.mac === mac);
    if (exist) throw new ConflictException('Ce poste est déjà déclaré dans Wazo');
    const un = (await this.wazo.get<any>('/confd/1.1/devices/unallocated', x.t).catch(() => null))?.items?.find((d: any) => d.mac === mac);
    let dev: any;
    if (un) { await this.wazo.put(`/confd/1.1/devices/unallocated/${un.id}`, undefined, x.t); dev = un; }
    else dev = await this.wazo.post<any>('/confd/1.1/devices', { mac, ...(b.sn?.trim() ? { sn: b.sn.trim().slice(0, 64) } : {}), ...(b.model?.trim() ? { description: (modelById(b.model.trim()) ? modelLabel(modelById(b.model.trim())!) : b.model.trim()).slice(0, 80) } : {}) }, x.t);
    await this.secure(user, id, dev.id, ip, true);
    let who = '';
    if (borne) {
      const r = await this.saveBorne(user, id, dev.id, borne, ip, true);
      who = ` avec ${r.handsets.filter((h) => h.lineId).length} combiné(s)${r.radio.length ? ` et ${r.radio.length} base(s)` : ''}`;
    } else if (b.lineId) {
      const line = await this.wazo.get<any>(`/confd/1.1/lines/${b.lineId}`, x.t).catch(() => { throw new NotFoundException('Ligne introuvable'); });
      if (line.device_id) throw new BadRequestException('Cette ligne a déjà un poste');
      await applySlot(this.wazo, x.t, line, dev.id, await planSlot(this.wazo, x.t, dev, line.id));
      who = line.users?.[0] ? ` pour ${line.users[0].firstname ?? ''} ${line.users[0].lastname ?? ''}`.trimEnd() : ` sur la ligne ${line.extensions?.[0]?.exten ?? b.lineId}`;
    }
    await this.log(x, 'Poste préparé depuis le stock', `${mac}${b.sn ? ` (n° ${b.sn})` : ''}${who}`);
    // Enregistrement au RPS en arrière-plan : ne bloque ni n'échoue la préparation.
    void this.rps?.syncDevice(x.id, dev.id, { id: user.id, name: user.name, ip });
    return { id: dev.id, mac, assigned: !!b.lineId || !!borne };
  }

  // ===== Borne DECT : un combiné par compte, et les bases radio d'un DECT Manager =====
  private lineView = (l: any) => ({ lineId: Number(l.id), ext: String(l.extensions?.[0]?.exten ?? ''), who: l.users?.[0] ? `${l.users[0].firstname ?? ''} ${l.users[0].lastname ?? ''}`.trim() : 'Ligne libre' });
  private async borneLines(x: Ctx, deviceId: string) {
    const all: any[] = (await this.wazo.get<any>('/confd/1.1/lines?recurse=false', x.t))?.items ?? [];
    // La liste ne donne pas toujours la position : chaque ligne de la borne est relue.
    const on: any[] = await Promise.all(all.filter((l) => l.device_id === deviceId).map((l) => this.wazo.get<any>(`/confd/1.1/lines/${l.id}`, x.t).then((f) => ({ ...l, ...f }), () => l)));
    return { all, on };
  }

  async borne(user: AuthUser, id: string, deviceId: string) {
    this.gc(user);
    const x = await this.ctx(user, id); const d = await this.device(x, deviceId);
    const i = deviceInfo(d);
    if (i.role !== 'borne') throw new BadRequestException('Ce poste n’est pas une borne DECT');
    const { all, on } = await this.borneLines(x, deviceId);
    const dect = readDect((await this.ownConfig(d, deviceId))?.raw_config);
    const byPos = new Map(on.map((l) => [Number(l.position) || 1, l]));
    const count = Math.max(dect.handsets.length, 0, ...byPos.keys());
    const handsets = Array.from({ length: count }, (_, k) => {
      const l = byPos.get(k + 1);
      return { n: k + 1, ...(dect.handsets[k] ?? { model: '', ipui: '' }), ...(l ? this.lineView(l) : { lineId: null, ext: '', who: '' }) };
    });
    return { name: i.name, mac: d.mac ?? '', lines: i.lines, bases: i.bases, ipui: i.ipui, dm: isDm(i), handsets, radio: dect.bases, free: all.filter((l) => !l.device_id).map(this.lineView) };
  }

  // Enregistre la borne : lignes posées sur leur compte (combiné n = position n), combinés
  // et bases écrits dans la configuration propre de la borne, puis resynchronisation.
  async saveBorne(user: AuthUser, id: string, deviceId: string, b: { handsets?: unknown; bases?: unknown }, ip: string, internal = false) {
    if (!internal) this.gc(user);
    const x = await this.ctx(user, id, ip); const d = await this.device(x, deviceId);
    const i = deviceInfo(d);
    const dect = checkDect(i, b);
    const want = (Array.isArray(b.handsets) ? b.handsets : []).map((h: any) => (Number(h?.lineId) > 0 ? Number(h.lineId) : null));
    const target = new Map<number, number>();
    want.forEach((lid, k) => { if (!lid) return; if (target.has(lid)) throw new BadRequestException('Une ligne ne peut être que sur un combiné'); target.set(lid, k + 1); });
    const { all, on } = await this.borneLines(x, deviceId);
    for (const lid of target.keys()) {
      const l = all.find((y) => Number(y.id) === lid);
      if (!l) throw new NotFoundException('Ligne introuvable');
      if (l.device_id && l.device_id !== deviceId) throw new BadRequestException(`La ligne ${this.lineView(l).ext} a déjà un poste`);
    }
    const label = `${i.name} ${d.mac ?? deviceId}`;
    try {
      // Les lignes qui quittent la borne ou changent de compte sont d'abord retirées.
      const was = new Map<number, number>();
      for (const l of on) {
        const pos = Number(l.position) || 1;
        if (target.get(Number(l.id)) === pos) { was.set(Number(l.id), pos); continue; }
        await this.wazo.del(`/confd/1.1/lines/${l.id}/devices/${deviceId}`, x.t);
      }
      for (const [lid, pos] of target) {
        if (was.get(lid) === pos) continue;
        const l = await this.wazo.get<any>(`/confd/1.1/lines/${lid}`, x.t);
        if ((l.position ?? 1) !== pos) await this.wazo.put(`/confd/1.1/lines/${lid}`, { position: pos }, x.t);
        await this.wazo.put(`/confd/1.1/lines/${lid}/devices/${deviceId}`, undefined, x.t);
      }
      // Configuration propre à la borne (créée avec ses identifiants si elle n'existe pas).
      let own = await this.ownConfig(await this.device(x, deviceId), deviceId);
      if (!own) { await this.secure(user, id, deviceId, ip, true, true); own = await this.ownConfig(await this.device(x, deviceId), deviceId); }
      if (!own) throw new BadRequestException('Configuration de la borne introuvable');
      const names: Record<number, string> = {};
      for (const [lid, pos] of target) { const v = this.lineView(all.find((y) => Number(y.id) === lid)); names[pos] = v.who === 'Ligne libre' ? v.ext : v.who; }
      const raw: Record<string, unknown> = { ...(own.raw_config ?? {}) };
      delete raw[DECT.data]; delete raw[DECT.cfg];
      if (dect.handsets.length || dect.bases.length) { raw[DECT.data] = dect; raw[DECT.cfg] = dectCfg(i, dect, names); }
      const lv = readLevel(raw);
      await this.wazo.provd('PUT', `/cfg_mgr/configs/${cfgId(deviceId)}`, { config: { ...own, raw_config: applyLevel(raw, 'device', lv.set, lv.raw) } });
      await this.wazo.get(`/confd/1.1/devices/${deviceId}/synchronize`, x.t).catch(() => undefined);
    } catch (e) {
      await this.audit.log({ actorId: user.id, actorName: user.name, action: 'Borne DECT modifiée', target: label, clientId: x.id, ip, ok: false, after: { erreur: (e as Error).message } });
      throw e;
    }
    await this.log(x, 'Borne DECT modifiée', label, { combinés: dect.handsets.length, lignes: target.size, bases: dect.bases.length });
    return this.borne({ ...user, kind: 'GC' } as AuthUser, id, deviceId);
  }

  // ===== Cycle de vie d'un poste : dissocier, remplacer, supprimer (comptes GC) =====
  // Lignes du poste, avec de quoi les nommer dans l'historique.
  private async linesOf(x: Ctx, deviceId: string) {
    const r = await this.wazo.get<any>(`/confd/1.1/devices/${deviceId}/lines`, x.t).catch(() => ({ items: [] }));
    const ids = [...new Set<number>((r?.items ?? []).map((a: any) => Number(a.line_id)).filter((n: number) => n > 0))];
    return Promise.all(ids.map(async (lineId) => {
      const l = await this.wazo.get<any>(`/confd/1.1/lines/${lineId}`, x.t).catch(() => null);
      const u = l?.users?.[0];
      return { lineId, position: (l?.position ?? null) as number | null, label: `ligne ${l?.extensions?.[0]?.exten ?? lineId}${u ? `, ${`${u.firstname ?? ''} ${u.lastname ?? ''}`.trim()}` : ''}` };
    }));
  }
  private name = (d: any) => `${`${d.vendor ?? ''} ${d.model ?? ''}`.trim() || d.description || 'Poste'} ${d.mac ?? d.id}`;
  // La configuration propre au poste ne sert plus à rien quand il quitte sa ligne.
  private dropOwn = (deviceId: string) => this.wazo.provd('DELETE', `/cfg_mgr/configs/${cfgId(deviceId)}`).catch(() => undefined);

  // Postes qui peuvent prendre la place d'un autre : sans ligne chez ce client, ou détectés sur le réseau sans client.
  async candidates(user: AuthUser, id: string, deviceId: string) {
    this.gc(user);
    const x = await this.ctx(user, id); await this.device(x, deviceId);
    const [devs, lines, un] = await Promise.all([
      this.wazo.get<any>('/confd/1.1/devices', x.t).then((r) => r?.items ?? []),
      this.wazo.get<any>('/confd/1.1/lines?recurse=false', x.t).then((r) => r?.items ?? []),
      this.wazo.get<any>('/confd/1.1/devices/unallocated', x.t).then((r) => r?.items ?? []).catch(() => []),
    ]);
    const used = new Set(lines.map((l: any) => l.device_id).filter(Boolean));
    const row = (d: any, src: 'client' | 'reseau') => ({ id: d.id, mac: d.mac ?? '', model: `${d.vendor ?? ''} ${d.model ?? ''}`.trim() || d.description || 'Modèle inconnu', ip: d.ip ?? '', src });
    return [...devs.filter((d: any) => d.id !== deviceId && !used.has(d.id)).map((d: any) => row(d, 'client')), ...un.filter((d: any) => d.id !== deviceId).map((d: any) => row(d, 'reseau'))];
  }

  // Dissocier : la ligne et l'utilisateur restent, le poste repart en attente (autoprovision).
  // Sur une borne, lineId retire une seule ligne : les autres comptes restent en place.
  async dissociate(user: AuthUser, id: string, deviceId: string, ip: string, lineId?: number) {
    this.gc(user);
    const x = await this.ctx(user, id, ip); const d = await this.device(x, deviceId);
    const all = await this.linesOf(x, deviceId);
    if (!all.length) throw new BadRequestException('Ce poste n’est attribué à aucune ligne');
    const lines = lineId ? all.filter((l) => l.lineId === lineId) : all;
    if (!lines.length) throw new BadRequestException('Cette ligne n’est pas sur ce poste');
    const rest = all.length - lines.length;
    const action = rest ? 'Ligne retirée de la borne' : 'Poste dissocié de sa ligne';
    try {
      for (const l of lines) await this.wazo.del(`/confd/1.1/lines/${l.lineId}/devices/${deviceId}`, x.t);
    } catch (e) {
      await this.audit.log({ actorId: user.id, actorName: user.name, action, target: this.name(d), clientId: x.id, ip, ok: false, after: { erreur: (e as Error).message } });
      throw e;
    }
    if (!rest) await this.dropOwn(deviceId);
    // Le poste relit sa configuration : sans ligne, il repasse sur le compte d'attente.
    await this.wazo.get(`/confd/1.1/devices/${deviceId}/synchronize`, x.t).catch(() => undefined);
    await this.log(x, action, `${this.name(d)} (${lines.map((l) => l.label).join(' ; ')})`);
    return { ok: true, lines: lines.length, rest };
  }

  // Remplacer un poste en panne : le nouveau reprend les lignes (donc les touches de fonction,
  // portées par l'utilisateur) et le mot de passe d'accès propre à l'ancien, sinon il en reçoit un neuf.
  async replace(user: AuthUser, id: string, deviceId: string, b: { deviceId?: string; mac?: string; removeOld?: boolean }, ip: string) {
    this.gc(user);
    const x = await this.ctx(user, id, ip); const old = await this.device(x, deviceId);
    const lines = await this.linesOf(x, deviceId);
    if (!lines.length) throw new BadRequestException('Ce poste n’est attribué à aucune ligne : attribue directement le nouveau');
    // Le nouveau poste : choisi parmi les postes en attente, ou donné par son adresse MAC.
    let neo: any = null, fromNet = false;
    if (b.deviceId) {
      if (!/^[0-9a-f]{32}$/.test(b.deviceId)) throw new BadRequestException('Poste de remplacement introuvable');
      neo = await this.wazo.get<any>(`/confd/1.1/devices/${b.deviceId}`, x.t).catch(() => null);
      if (!neo) { neo = (await this.wazo.get<any>('/confd/1.1/devices/unallocated', x.t).catch(() => null))?.items?.find((d: any) => d.id === b.deviceId) ?? null; fromNet = !!neo; }
      if (!neo) throw new NotFoundException('Poste de remplacement introuvable');
    } else if (b.mac) {
      const mac = normMac(b.mac);
      neo = (await this.wazo.get<any>(`/confd/1.1/devices?search=${encodeURIComponent(mac)}`, x.t).catch(() => null))?.items?.find((d: any) => d.mac === mac) ?? null;
      if (!neo) { neo = (await this.wazo.get<any>('/confd/1.1/devices/unallocated', x.t).catch(() => null))?.items?.find((d: any) => d.mac === mac) ?? null; fromNet = !!neo; }
      if (!neo) {
        // Peut-être déjà déclaré chez un autre client : on ne le prend pas.
        const other = (await this.wazo.get<any>(`/confd/1.1/devices?search=${encodeURIComponent(mac)}&recurse=true`, x.t).catch(() => null))?.items?.find((d: any) => d.mac === mac);
        if (other) throw new ConflictException('Ce poste est déjà déclaré chez un autre client');
        neo = await this.wazo.post<any>('/confd/1.1/devices', { mac, description: `Remplace ${old.mac ?? deviceId}`.slice(0, 80) }, x.t);
      }
    } else throw new BadRequestException('Choisis le poste de remplacement ou saisis son adresse MAC');
    if (neo.id === deviceId) throw new BadRequestException('Le poste de remplacement est le même que l’ancien');
    if (!fromNet && (await this.linesOf(x, neo.id)).length) throw new BadRequestException('Le poste de remplacement est déjà attribué à une ligne');
    // Une borne se remplace par une borne qui porte au moins autant de lignes. Modèle encore
    // inconnu (déclaré par sa seule MAC) : on fait confiance au technicien.
    refuseRole(neo);
    const room = capacity(neo);
    if (lines.length > room && deviceInfo(neo).known)
      throw new BadRequestException(`Le remplaçant porte ${room} ligne${room > 1 ? 's' : ''}, l’ancien en a ${lines.length}`);
    // Un poste simple prend sa ligne en position 1, même si elle venait d'une borne.
    const single = deviceInfo(neo).role !== 'borne';

    // Mot de passe d'accès de l'ancien poste (configuration provd propre), lu avant qu'il ne quitte sa ligne.
    const own = (await this.ownConfig(old, deviceId))?.raw_config;
    // Les réglages propres à l'ancien poste (langue, VLAN, Yealink...) suivent aussi.
    const settings: Record<string, unknown> = {};
    for (const k of [...STD_KEYS, META.set, META.raw, EXTRA.device]) if (own?.[k] !== undefined) settings[k] = own[k];
    const creds = own?.admin_password
      ? { admin_username: own.admin_username || 'admin', admin_password: own.admin_password, user_username: own.user_username || 'user', user_password: own.user_password || genPassword() }
      : null;
    const waiting = await this.autoprovState(neo.id).catch(() => null);
    const label = `${this.name(old)} par ${neo.mac ?? neo.id} (${lines.map((l) => l.label).join(' ; ')})`;
    const done: number[] = [];
    try {
      for (const l of lines) await this.wazo.del(`/confd/1.1/lines/${l.lineId}/devices/${deviceId}`, x.t);
      if (fromNet) await this.wazo.put(`/confd/1.1/devices/unallocated/${neo.id}`, undefined, x.t);
      for (const l of lines) {
        if (single && lines.length === 1 && l.position !== 1) await this.wazo.put(`/confd/1.1/lines/${l.lineId}`, { position: 1 }, x.t);
        await this.wazo.put(`/confd/1.1/lines/${l.lineId}/devices/${neo.id}`, undefined, x.t); done.push(l.lineId);
      }
    } catch (e) {
      // Retour en arrière : les lignes reviennent sur l'ancien poste, rien n'est perdu.
      for (const l of done) await this.wazo.del(`/confd/1.1/lines/${l}/devices/${neo.id}`, x.t).catch(() => undefined);
      for (const l of lines) await this.wazo.put(`/confd/1.1/lines/${l.lineId}/devices/${deviceId}`, undefined, x.t).catch(() => undefined);
      if (creds) await this.writeOwn(x, await this.wazo.get<any>(`/confd/1.1/devices/${deviceId}`, x.t), deviceId, creds).catch(() => undefined);
      await this.audit.log({ actorId: user.id, actorName: user.name, action: 'Poste remplacé', target: label, clientId: x.id, ip, ok: false, after: { erreur: (e as Error).message } });
      throw e;
    }
    // Le mot de passe suit le poste ; à défaut, le nouveau reçoit le sien.
    const fresh = await this.wazo.get<any>(`/confd/1.1/devices/${neo.id}`, x.t);
    let pw: 'conservé' | 'nouveau' | 'non posé' = creds ? 'conservé' : 'nouveau';
    try { await this.writeOwn(x, fresh, neo.id, creds ?? { admin_username: 'admin', admin_password: genPassword(), user_username: 'user', user_password: genPassword() }, settings); }
    catch (e) { pw = 'non posé'; await this.audit.log({ actorId: user.id, actorName: user.name, action: 'Mot de passe du poste non posé', target: this.name(fresh), clientId: x.id, ip, ok: false, after: { erreur: (e as Error).message } }).catch(() => undefined); }
    await this.dropOwn(deviceId);
    let removed = false;
    if (b.removeOld) { removed = await this.wazo.del(`/confd/1.1/devices/${deviceId}`, x.t).then(() => true, () => false); }
    else await this.wazo.get(`/confd/1.1/devices/${deviceId}/synchronize`, x.t).catch(() => undefined);
    if (waiting) await this.wakeAutoprov(waiting).catch(() => 0);
    await this.log(x, 'Poste remplacé', label, { motDePasse: pw, ancienPoste: removed ? 'supprimé' : 'en attente' });
    void this.rps?.syncDevice(x.id, neo.id, { id: user.id, name: user.name, ip });
    if (removed) void this.rps?.unregister(x.id, old.mac, { id: user.id, name: user.name, ip });
    return { ok: true, id: neo.id, mac: neo.mac ?? '', password: pw, oldRemoved: removed };
  }

  // Supprimer un poste du client : confirmation explicite (son adresse MAC), lignes conservées.
  async remove(user: AuthUser, id: string, deviceId: string, confirm: string, ip: string) {
    this.gc(user);
    const x = await this.ctx(user, id, ip); const d = await this.device(x, deviceId);
    const want = String(d.mac ?? deviceId).toLowerCase();
    if (String(confirm ?? '').toLowerCase().replace(/-/g, ':') !== want) throw new BadRequestException('Confirmation manquante : adresse MAC du poste attendue');
    const lines = await this.linesOf(x, deviceId);
    try {
      // Wazo refuse de supprimer un poste encore relié à une ligne.
      for (const l of lines) await this.wazo.del(`/confd/1.1/lines/${l.lineId}/devices/${deviceId}`, x.t);
      await this.wazo.del(`/confd/1.1/devices/${deviceId}`, x.t);
    } catch (e) {
      await this.audit.log({ actorId: user.id, actorName: user.name, action: 'Poste supprimé', target: this.name(d), clientId: x.id, ip, ok: false, after: { erreur: (e as Error).message } });
      throw e;
    }
    await this.dropOwn(deviceId);
    await this.log(x, 'Poste supprimé', `${this.name(d)}${lines.length ? ` (${lines.map((l) => l.label).join(' ; ')})` : ''}`);
    void this.rps?.unregister(x.id, d.mac, { id: user.id, name: user.name, ip });
    return { ok: true };
  }
}
