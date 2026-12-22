import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { assertInScope, scopeWhere } from '../common/scope';

// fam : téléphone fixe (écran et touches) ou sans fil (combiné DECT ou Wi-Fi, sans touches programmables).
// borne : la ligne est un compte d'une borne DECT (position sur la borne, lignes portées, maximum).
export interface Poste { lineId: number; deviceId: string | null; fam: 'fixe' | 'sansfil' | null; ext: string; who: string; userUuid: string | null; model: string; mac: string; ip: string | null; version: string | null; st: 'ok' | 'off' | 'fail' | 'none'; detail: string; reload?: string; borne?: { pos: number | null; used: number; max: number }; }
import { reloadView } from '../devices/reload-state';

// Configuration du poste : envoyée, relue par le poste (appliquée), pas relue, en échec ou prévue cette nuit.
export type SyncInfo = { state: string; at: number | null; fetchedAt: number | null; err: string | null };
import { deviceInfo } from '../devices/models.catalog';

@Injectable()
export class ClientsService {
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService) {}

  async get(user: AuthUser, id: string) {
    const c = await this.prisma.client.findUnique({ where: { id }, include: { partner: true } });
    assertInScope(user, c);
    return c!;
  }

  async list(user: AuthUser) {
    const clients = await this.prisma.client.findMany({ where: scopeWhere(user), include: { partner: true }, orderBy: { name: 'asc' } });
    const states = await this.wazo.endpointStates();
    return Promise.all(clients.map(async (c) => {
      const postes = await this.postesOf(c.wazoTenantUuid, states).catch(() => null);
      const off = postes?.filter((p) => p.st === 'off').length ?? 0;
      const fail = postes?.filter((p) => p.st === 'fail').length ?? 0;
      return {
        id: c.id, name: c.name, city: c.city, partner: { id: c.partner.id, name: c.partner.name, color: c.partner.color },
        mainNumber: c.mainNumber, total: postes?.length ?? 0, reg: postes?.filter((p) => p.st === 'ok').length ?? 0, off, fail, wazoOk: postes !== null,
      };
    }));
  }

  async postes(user: AuthUser, id: string) {
    const c = await this.get(user, id);
    const list = await this.postesOf(c.wazoTenantUuid, await this.wazo.endpointStates());
    // Rechargement après le dernier envoi de réglages (voir devices/reload-state.ts).
    const rows: any[] = await (this.prisma as any).deviceSync?.findMany({ where: { clientId: c.id } }).catch(() => []) ?? [];
    const by = new Map(rows.map((r) => [r.deviceId, r]));
    // Envoi prévu cette nuit (réglages des postes enregistrés « plus tard ») : voir settings.service.ts.
    const pend: string[] = Array.isArray((c as any).meta?.pendingSync) ? (c as any).meta.pendingSync.map(String) : [];
    const ms = (d: any) => (d ? new Date(d).getTime() : null);
    return list.map((p) => {
      if (!p.deviceId) return p;
      const r = by.get(p.deviceId);
      const waiting = pend.includes('*') || pend.includes(p.deviceId);
      const sync: SyncInfo = { state: waiting ? 'attente' : reloadView(r), at: ms(r?.at), fetchedAt: ms(r?.lastFetchAt), err: r?.err ?? null };
      return { ...p, reload: reloadView(r), sync };
    });
  }

  private async postesOf(tenant: string, states: Map<string, string>): Promise<Poste[]> {
    const [lines, devices] = await Promise.all([
      this.wazo.get<{ items: any[] }>('/confd/1.1/lines?recurse=false', tenant),
      this.wazo.get<{ items: any[] }>('/confd/1.1/devices', tenant),
    ]);
    const devById = new Map(devices.items.map((d) => [d.id, d]));
    const used = new Map<string, number>();
    for (const l of lines.items) if (l.device_id) used.set(l.device_id, (used.get(l.device_id) ?? 0) + 1);
    return lines.items.map((l) => {
      const d = l.device_id ? devById.get(l.device_id) : null;
      const u = l.users?.[0];
      const ds = l.endpoint_sip ? states.get(l.endpoint_sip.name) : undefined;
      let st: Poste['st'] = 'none', detail = 'Aucun poste associé';
      if (d) {
        if (d.status && d.status !== 'configured') { st = 'fail'; detail = 'Poste pas encore provisionné'; }
        else if (!ds || ds === 'Unavailable') { st = 'off'; detail = 'Non enregistré'; }
        else { st = 'ok'; detail = ds === 'In use' ? 'En communication' : 'Enregistré'; }
      }
      return {
        lineId: l.id, deviceId: d?.id ?? null, fam: d ? (deviceInfo(d).dect ? 'sansfil' as const : 'fixe' as const) : null, ext: l.extensions?.[0]?.exten ?? '', who: u ? `${u.firstname ?? ''} ${u.lastname ?? ''}`.trim() : 'Ligne libre',
        userUuid: u?.uuid ?? null, model: d ? `${d.vendor ?? ''} ${d.model ?? ''}`.trim() || d.description || 'Modèle inconnu' : '', mac: d?.mac ?? '', ip: d?.ip ?? null, version: d?.version ?? null, st, detail,
        ...(d && deviceInfo(d).role === 'borne' ? { borne: { pos: l.position ?? null, used: used.get(d.id) ?? 0, max: deviceInfo(d).lines } } : {}),
      };
    }).sort((a, b) => a.ext.localeCompare(b.ext, 'fr', { numeric: true }));
  }

  async users(user: AuthUser, id: string) {
    const c = await this.get(user, id);
    const r = await this.wazo.get<{ items: any[] }>('/confd/1.1/users?recurse=false', c.wazoTenantUuid);
    return r.items.map((u) => ({ uuid: u.uuid, name: `${u.firstname ?? ''} ${u.lastname ?? ''}`.trim(), email: u.email, lines: (u.lines ?? []).map((l: any) => l.extensions?.[0]?.exten).filter(Boolean) }));
  }

  // Actions sur un poste : toujours tracees, avec l'etat avant et apres.
  async deviceAction(user: AuthUser, id: string, deviceId: string, action: 'synchronize' | 'autoprov', ip: string) {
    const c = await this.get(user, id);
    const dev = await this.wazo.get<any>(`/confd/1.1/devices/${encodeURIComponent(deviceId)}`, c.wazoTenantUuid);
    const label = action === 'synchronize' ? 'Poste resynchronisé (redémarrage)' : 'Poste remis en autoprovision';
    try {
      await this.wazo.get(`/confd/1.1/devices/${encodeURIComponent(deviceId)}/${action}`, c.wazoTenantUuid);
      await this.audit.log({ actorId: user.id, actorName: user.name, action: label, target: `${dev.mac ?? deviceId}`, clientId: c.id, before: { status: dev.status }, ip });
      return { ok: true };
    } catch (e) {
      await this.audit.log({ actorId: user.id, actorName: user.name, action: label, target: `${dev.mac ?? deviceId}`, clientId: c.id, ip, ok: false, after: { erreur: (e as Error).message } });
      throw e;
    }
  }
}
