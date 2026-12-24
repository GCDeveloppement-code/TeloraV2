import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { alert, plain } from '../alerts/discord';

export interface AuditEntry {
  actorId?: string | null; actorName: string; action: string; target?: string;
  clientId?: string | null; before?: unknown; after?: unknown; ip?: string; ok?: boolean;
  alert?: string; // étiquette : l'action part aussi dans le salon sécurité de Discord
}

@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}

  async log(e: AuditEntry) {
    if (e.alert) void alert('security', e.alert, [e.action, e.target, `par ${e.actorName}`, e.ip && `IP ${e.ip}`].filter(Boolean).map((x) => plain(x)).join(' | '));
    await this.prisma.auditLog.create({
      data: {
        actorId: e.actorId ?? null, actorName: e.actorName, action: e.action, target: e.target,
        clientId: e.clientId ?? null, ip: e.ip, ok: e.ok ?? true,
        before: (e.before ?? undefined) as Prisma.InputJsonValue | undefined,
        after: (e.after ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  }

  list(where: Prisma.AuditLogWhereInput, take = 100, by: 'at' | 'id' = 'at') {
    return this.prisma.auditLog.findMany({ where, orderBy: { [by]: 'desc' }, take }).then((rows) =>
      rows.map((r) => ({ ...r, id: r.id.toString() })),
    );
  }
}
