import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';

// Note chaque envoi de configuration à un poste (DeviceSync : envoyé ou échec, avec l'heure),
// quel que soit l'écran d'où il part : réglages, borne DECT, touches, attribution, Resynchroniser...
// Le poste qui relit ensuite son fichier est noté par prov-hit.service.ts : reload-state.ts
// en tire « appliqué » ou « pas rechargé ».
@Injectable()
export class SyncTrackerService implements OnModuleInit {
  private clientOf = new Map<string, string>();
  constructor(private prisma: PrismaService, private wazo: WazoService) {}

  onModuleInit() { this.wazo.onDeviceSync((d, t, err) => { void this.note(d, t, err); }); }

  async note(deviceId: string, tenant: string | undefined, err: string | null) {
    if (!/^[0-9a-f]{32}$/.test(deviceId) || !tenant) return;
    try {
      let clientId = this.clientOf.get(tenant);
      if (!clientId) {
        const c = await this.prisma.client.findFirst({ where: { wazoTenantUuid: tenant }, select: { id: true } });
        if (!c) return;
        clientId = c.id; this.clientOf.set(tenant, clientId);
      }
      const data = { clientId, state: err ? 'echec' : 'envoye', err, at: new Date() };
      await (this.prisma as any).deviceSync.upsert({ where: { deviceId }, create: { deviceId, ...data }, update: data });
    } catch { /* l'état est informatif : ne bloque jamais l'envoi */ }
  }
}
