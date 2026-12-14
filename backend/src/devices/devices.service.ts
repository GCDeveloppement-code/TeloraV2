import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { ClientsService } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import { provisioningKey } from './tenant-net';
import { clockRaw, withClock, zoneOf } from './clock';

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
  constructor(private wazo: WazoService, private audit: AuditService, private auth: AuthService, private clients: ClientsService) {}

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
    // Sans clé pour ce client, Wazo refuse de configurer le poste quand la clé est exigée.
    await provisioningKey(this.wazo, x.t).catch(() => undefined);
    // Le poste reçoit aussi l'heure du client (fuseau, heure d'été, NTP) : voir clock.ts.
    const prev = (await this.wazo.provd<any>('GET', `/cfg_mgr/configs/${cfgId(deviceId)}`).catch(() => null))?.config;
    const raw = { ...withClock(prev?.raw_config, clockRaw(zoneOf(x.meta), d)), admin_username: 'admin', admin_password: genPassword(), user_username: 'user', user_password: genPassword() };
    const parent = d.template_id && d.template_id !== cfgId(deviceId) ? d.template_id : 'defaultconfigdevice';
    const config = { id: cfgId(deviceId), label: `Telora ${d.mac ?? deviceId}`, X_type: 'device', parent_ids: prev?.parent_ids?.length ? prev.parent_ids : [parent], raw_config: raw, deletable: true };
    await this.wazo.provd(prev ? 'PUT' : 'POST', prev ? `/cfg_mgr/configs/${cfgId(deviceId)}` : '/cfg_mgr/configs', { config });
    if (d.template_id !== cfgId(deviceId)) await this.wazo.put(`/confd/1.1/devices/${deviceId}`, { ...editableDevice(d), template_id: cfgId(deviceId) }, x.t);
    await this.wazo.get(`/confd/1.1/devices/${deviceId}/synchronize`, x.t).catch(() => undefined);
    if (!silent) await this.log(x, prev?.raw_config?.admin_password ? 'Mot de passe du poste changé' : 'Mot de passe propre au poste créé', `${d.model ?? 'Poste'} ${d.mac ?? deviceId}`);
    return { secured: true, username: 'admin' };
  }

  // Lecture du mot de passe : GC, code frais, trace. Jamais stocké ni journalisé en clair.
  async reveal(user: AuthUser, id: string, deviceId: string, code: string, ip: string) {
    this.gc(user);
    const x = await this.ctx(user, id, ip); const d = await this.device(x, deviceId);
    await this.auth.confirmCode(user, code, ip, `mot de passe du poste ${d.mac ?? deviceId}`);
    const mine = await this.ownConfig(d, deviceId);
    const own = !!mine?.raw_config?.admin_password;
    // Sans mot de passe propre, c'est celui du modèle dont hérite le poste.
    const from = mine ? mine.parent_ids?.[0] : d.template_id;
    const raw = own ? mine.raw_config : (await this.wazo.provd<any>('GET', `/cfg_mgr/configs/${from || 'defaultconfigdevice'}`))?.config?.raw_config ?? {};
    await this.log(x, 'Mot de passe du poste consulté', `${d.model ?? 'Poste'} ${d.mac ?? deviceId}`);
    return { username: raw.admin_username || 'admin', password: raw.admin_password || 'admin', shared: !own };
  }

  // Préparation depuis le stock : MAC (+ numéro de série), et la ligne si on la connaît déjà.
  async prepare(user: AuthUser, id: string, b: { mac: string; sn?: string; model?: string; lineId?: number }, ip: string) {
    this.gc(user);
    const x = await this.ctx(user, id, ip); const mac = normMac(b.mac);
    const exist = (await this.wazo.get<any>(`/confd/1.1/devices?search=${encodeURIComponent(mac)}&recurse=true`, x.t).catch(() => null))?.items?.find((d: any) => d.mac === mac);
    if (exist) throw new ConflictException('Ce poste est déjà déclaré dans Wazo');
    const un = (await this.wazo.get<any>('/confd/1.1/devices/unallocated', x.t).catch(() => null))?.items?.find((d: any) => d.mac === mac);
    let dev: any;
    if (un) { await this.wazo.put(`/confd/1.1/devices/unallocated/${un.id}`, undefined, x.t); dev = un; }
    else dev = await this.wazo.post<any>('/confd/1.1/devices', { mac, ...(b.sn?.trim() ? { sn: b.sn.trim().slice(0, 64) } : {}), ...(b.model?.trim() ? { description: b.model.trim().slice(0, 80) } : {}) }, x.t);
    await this.secure(user, id, dev.id, ip, true);
    let who = '';
    if (b.lineId) {
      const line = await this.wazo.get<any>(`/confd/1.1/lines/${b.lineId}`, x.t).catch(() => { throw new NotFoundException('Ligne introuvable'); });
      if (line.device_id) throw new BadRequestException('Cette ligne a déjà un poste');
      await this.wazo.put(`/confd/1.1/lines/${b.lineId}/devices/${dev.id}`, undefined, x.t);
      who = line.users?.[0] ? ` pour ${line.users[0].firstname ?? ''} ${line.users[0].lastname ?? ''}`.trimEnd() : ` sur la ligne ${line.extensions?.[0]?.exten ?? b.lineId}`;
    }
    await this.log(x, 'Poste préparé depuis le stock', `${mac}${b.sn ? ` (n° ${b.sn})` : ''}${who}`);
    return { id: dev.id, mac, assigned: !!b.lineId };
  }
}
