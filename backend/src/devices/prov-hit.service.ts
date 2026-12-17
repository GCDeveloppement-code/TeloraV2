import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { macOfUri } from './reload-state';

// Un poste vient de redemander son fichier de configuration : on note l'heure.
// L'adresse contient la clé du client : elle n'est ni journalisée ni conservée.
@Injectable()
export class ProvHitService {
  constructor(private prisma: PrismaService, private wazo: WazoService) {}

  async record(uri: string) {
    const mac = macOfUri(uri);
    if (!mac) return false;
    try {
      const r = await this.wazo.get<{ items: { id: string; mac?: string }[] }>(`/confd/1.1/devices?recurse=true&search=${encodeURIComponent(mac)}`);
      const dev = (r?.items ?? []).find((d) => (d.mac ?? '').toLowerCase() === mac);
      if (!dev) return false;
      await (this.prisma as any).deviceSync.updateMany({ where: { deviceId: dev.id }, data: { lastFetchAt: new Date() } });
      return true;
    } catch { return false; }
  }
}
