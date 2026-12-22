import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditEntry {
  actorId?: string | null; actorName: string; action: string; target?: string;
  clientId?: string | null; before?: unknown; after?: unknown; ip?: string; ok?: boolean;
}

@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}

  async log(e: AuditEntry) {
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
