import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import { provisioningKey } from '../devices/tenant-net';
import type { AuthUser } from '../auth/auth.types';
import { RpsError, YealinkRps, rpsConfig } from './yealink-rps.client';
import { deviceInfo } from '../devices/models.catalog';

// Enregistrement automatique des postes Yealink dans le RPS (redirection au premier
// démarrage vers le serveur de provisioning du client).
// - Idempotent : rejouer l'enregistrement donne le même résultat (déjà chez nous : on
//   remplace l'entrée ; chez un autre compte Yealink : erreur, jamais écrasé).
// - Ne bloque jamais l'appelant : aucune méthode « sync » ne lève d'exception, l'état
//   (ok / erreur) est gardé en base et l'échec part dans l'historique.
// - Aucun secret en base, en réponse ou en journal.

// Préfixes MAC (OUI) des postes Yealink : les autres marques ne passent pas par ce RPS.
// Yealink ouvre régulièrement de nouveaux préfixes (ex. C4FC22 sur les T7) : la liste ne suffit
// pas seule. Un poste est concerné s'il est Yealink d'après Wazo, ou d'après son préfixe, ou si
// sa marque est inconnue et que son préfixe n'est pas celui d'une autre marque.
const YEALINK_OUI = new Set(['001565', '805EC0', '805E0C', '249AD8', '44DBD2', '3C4A92', 'C4FC22']);
const OTHER_OUI = new Set(['000B82', 'C074AD', 'EC74D7', '0C383E', '00A859']); // Grandstream, Fanvil
export const isYealinkMac = (mac: string) => YEALINK_OUI.has(YealinkRps.mac(mac).slice(0, 6));
// Une base radio (W80B, W90B, W75B) suit son DECT Manager : elle ne passe jamais par le RPS,
// sinon elle serait redirigée vers Wazo au lieu de rejoindre son DM. Seul le DM (ou la borne) y va.
const concerne = (d: any): boolean => {
  if (!d?.mac) return false;
  const role = deviceInfo(d).role;
  if (role === 'base' || role === 'combine') return false;
  const v = String(d.vendor ?? '').toLowerCase();
  if (v.includes('yealink')) return true;
  if (v) return false;
  const oui = YealinkRps.mac(d.mac).slice(0, 6);
  return YEALINK_OUI.has(oui) || !OTHER_OUI.has(oui);
};

export type RpsState = 'EN_COURS' | 'OK' | 'ERREUR' | 'NON_CONCERNE';
export interface RpsView { state: RpsState; error: string | null; at: string | null; configured: boolean; sn: string | null }

@Injectable()
export class RpsService {
  private log = new Logger('Rps');
  private busy = new Set<string>();
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService, private clients: ClientsService) {}

  private async ctx(clientId: string) {
    const c = await this.prisma.client.findUnique({ where: { id: clientId } });
    if (!c) throw new NotFoundException();
    return c;
  }
  private async deviceOf(t: string, deviceId: string) {
    if (!/^[0-9a-f]{32}$/.test(deviceId)) throw new NotFoundException();
    return this.wazo.get<any>(`/confd/1.1/devices/${deviceId}`, t).catch(() => { throw new NotFoundException('Poste introuvable'); });
  }
  // Adresse de provisioning du client : celle affichée dans Postes (serveur + clé du client).
  private async provUrl(t: string): Promise<string> {
    const n = await this.wazo.get<any>('/confd/1.1/provisioning/networking', t);
    const host = (n?.provision_http_base_url || (n?.provision_host ? `http://${n.provision_host}:${n.provision_http_port ?? 8667}` : '')).replace(/\/+$/, '');
    if (!host) throw new RpsError('Adresse de provisioning du client introuvable');
    const key = await provisioningKey(this.wazo, t);
    if (!key) throw new RpsError('Clé de provisioning du client introuvable');
    return `${host}/${key}/`;
  }
  private async save(mac: string, clientId: string, state: RpsState, error: string | null) {
    const data = { clientId, state, lastError: error, syncedAt: new Date() };
    await this.prisma.rpsDevice.upsert({ where: { mac }, create: { mac, ...data }, update: data }).catch((e) => this.log.warn(`état RPS non sauvegardé : ${(e as Error).message}`));
  }

  // ===== Lecture (comptes GC, dans le périmètre du client) =====
  async view(user: AuthUser, id: string, deviceId: string): Promise<RpsView> {
    if (user.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC');
    const c = await this.clients.get(user, id);
    const d = await this.deviceOf(c.wazoTenantUuid, deviceId);
    const configured = !!rpsConfig();
    const sn: string | null = d.sn ? String(d.sn) : null;
    if (!concerne(d)) return { state: 'NON_CONCERNE', error: null, at: null, configured, sn };
    const r = await this.prisma.rpsDevice.findUnique({ where: { mac: YealinkRps.mac(d.mac) } });
    if (!r) return { state: 'ERREUR', error: configured ? 'Pas encore enregistré' : 'RPS non configuré', at: null, configured, sn };
    return { state: r.state as RpsState, error: r.lastError, at: r.syncedAt?.toISOString() ?? null, configured, sn };
  }

  // Bouton « Renvoyer au RPS ». Un numéro de série saisi est d'abord enregistré sur le poste (Wazo).
  async resend(user: AuthUser, id: string, deviceId: string, ip: string, sn?: string): Promise<RpsView> {
    if (user.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC');
    const c = await this.clients.get(user, id);
    let d = await this.deviceOf(c.wazoTenantUuid, deviceId);
    const num = sn?.trim().slice(0, 64);
    if (num && num !== d.sn) {
      const keep: Record<string, unknown> = {};
      for (const k of ['ip', 'mac', 'plugin', 'vendor', 'model', 'version', 'description', 'options', 'template_id']) if (d[k] !== undefined && d[k] !== null) keep[k] = d[k];
      await this.wazo.put(`/confd/1.1/devices/${deviceId}`, { ...keep, sn: num }, c.wazoTenantUuid);
      d = { ...d, sn: num };
      await this.audit.log({ actorId: user.id, actorName: user.name, ip, clientId: c.id, target: YealinkRps.mac(d.mac), action: 'Numéro de série du poste renseigné', ok: true }).catch(() => undefined);
    }
    await this.register(c.id, d.mac, { id: user.id, name: user.name, ip }, d.sn);
    return this.view(user, id, deviceId);
  }

  // ===== Appels internes (création, préparation, suppression d'un poste) : ne lèvent jamais =====
  async syncDevice(clientId: string, deviceId: string, by?: { id?: string; name: string; ip?: string }): Promise<void> {
    try {
      const c = await this.ctx(clientId);
      const d = await this.deviceOf(c.wazoTenantUuid, deviceId);
      if (!concerne(d)) return;
      await this.register(clientId, d.mac, by, d.sn);
    } catch (e) { this.log.warn(`synchronisation RPS abandonnée : ${(e as Error).message}`); }
  }

  private async register(clientId: string, rawMac: string, by?: { id?: string; name: string; ip?: string }, rawSn?: string | null): Promise<void> {
    const sn = rawSn ? String(rawSn).trim() : '';
    const mac = YealinkRps.mac(rawMac);
    if (this.busy.has(mac)) return;
    this.busy.add(mac);
    const actor = { actorId: by?.id ?? null, actorName: by?.name ?? 'Telora', ip: by?.ip, clientId, target: mac };
    try {
      const cfg = rpsConfig();
      if (!cfg) throw new RpsError('RPS non configuré');
      await this.save(mac, clientId, 'EN_COURS', null);
      const c = await this.ctx(clientId);
      const url = await this.provUrl(c.wazoTenantUuid);
      const api = new YealinkRps(cfg);
      const remark = `Telora ${c.name}`;
      const found = await api.find(mac);
      if (found) {
        // Déjà chez nous : on met à jour l'adresse du client.
        await api.patch(found.id, { uniqueServerUrl: url, remark });
      } else if (sn) {
        await api.add(mac, sn, url, remark);
      } else {
        // Sans numéro de série : possible seulement si Yealink a ouvert cette permission au compte.
        try { await api.addByMac(mac, url, remark); }
        catch (e) {
          // Les erreurs « propres » (autre compte, MAC invalide, réseau, quota) restent telles quelles.
          if (!(e instanceof RpsError) || !e.code || ['800004', '800001', '800003', '900429', '429'].includes(e.code)) throw e;
          throw new RpsError('Numéro de série requis pour le RPS');
        }
      }
      await this.save(mac, clientId, 'OK', null);
      await this.audit.log({ ...actor, action: 'Poste enregistré dans le RPS Yealink', ok: true }).catch(() => undefined);
    } catch (e) {
      const m = e instanceof RpsError ? e.message : 'Erreur interne lors de l’enregistrement RPS';
      if (!(e instanceof RpsError)) this.log.warn(`RPS ${mac} : ${(e as Error).message}`);
      await this.save(mac, clientId, 'ERREUR', m);
      await this.audit.log({ ...actor, action: 'Poste enregistré dans le RPS Yealink', ok: false, after: { erreur: m } }).catch(() => undefined);
    } finally { this.busy.delete(mac); }
  }

  // Retrait du RPS à la suppression du poste. Si le RPS échoue, la trace reste en erreur.
  async unregister(clientId: string, rawMac: string | undefined | null, by?: { id?: string; name: string; ip?: string }): Promise<void> {
    if (!rawMac || OTHER_OUI.has(YealinkRps.mac(rawMac).slice(0, 6))) return;
    const mac = YealinkRps.mac(rawMac);
    const actor = { actorId: by?.id ?? null, actorName: by?.name ?? 'Telora', ip: by?.ip, clientId, target: mac };
    try {
      const cfg = rpsConfig();
      if (!cfg) { await this.prisma.rpsDevice.deleteMany({ where: { mac } }); return; }
      const api = new YealinkRps(cfg);
      if (await api.find(mac)) await api.remove(mac);
      await this.prisma.rpsDevice.deleteMany({ where: { mac } });
      await this.audit.log({ ...actor, action: 'Poste retiré du RPS Yealink', ok: true }).catch(() => undefined);
    } catch (e) {
      const m = e instanceof RpsError ? e.message : 'Erreur interne lors du retrait RPS';
      await this.save(mac, clientId, 'ERREUR', `Retrait à refaire : ${m}`);
      await this.audit.log({ ...actor, action: 'Poste retiré du RPS Yealink', ok: false, after: { erreur: m } }).catch(() => undefined);
    }
  }
}
