import { Controller, ForbiddenException, Get, Query } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { AuditService } from './audit.service';
import { isPortalActor } from '../portal/portal.types';
import { assertInScope } from '../common/scope';

// Un partenaire ne voit pas qui agit chez GC ; les actions du client final gardent leur auteur.
const forPartner = <T extends { actorName: string }>(r: T) => ({ ...r, actorName: isPortalActor(r.actorName) ? r.actorName : 'Équipe support', ip: null });

@Controller('audit')
export class AuditController {
  constructor(private audit: AuditService, private prisma: PrismaService) {}

  // Journal des actions. Un partenaire ne lit que celui de ses clients, sans
  // les actions purement internes (connexions des comptes GC, etc.).
  @Get()
  async list(@CurrentUser() user: AuthUser, @Query('clientId') clientId?: string) {
    if (clientId) {
      const c = await this.prisma.client.findUnique({ where: { id: clientId } });
      assertInScope(user, c);
      const rows = await this.audit.list({ clientId });
      return user.kind === 'PARTNER' ? rows.map(forPartner) : rows;
    }
    if (user.kind === 'PARTNER') {
      const ids = (await this.prisma.client.findMany({ where: { partnerId: user.partnerId ?? '' }, select: { id: true } })).map((c) => c.id);
      const rows = await this.audit.list({ clientId: { in: ids } });
      return rows.map(forPartner);
    }
    return this.audit.list({});
  }

  // Journal complet (page Admin) : recherche, échecs seulement, pages de 50 (before = dernier id lu).
  @Get('all')
  async all(@CurrentUser() user: AuthUser, @Query('q') q?: string, @Query('failed') failed?: string, @Query('before') before?: string) {
    if (user.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC');
    const n = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    const has = { contains: n, mode: 'insensitive' as const };
    const byName = n ? (await this.prisma.client.findMany({ where: { name: has }, select: { id: true }, take: 200 })).map((c) => c.id) : [];
    const rows = await this.audit.list({
      ...(typeof before === 'string' && /^\d{1,18}$/.test(before) ? { id: { lt: BigInt(before) } } : {}), ...(failed === '1' ? { ok: false } : {}),
      ...(n ? { OR: [{ actorName: has }, { action: has }, { target: has }, { ip: has }, { clientId: { in: byName } }] } : {}),
    }, 51, 'id');
    const ids = [...new Set(rows.map((r) => r.clientId).filter((x): x is string => !!x))];
    const names = new Map((ids.length ? await this.prisma.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []).map((c) => [c.id, c.name]));
    return { rows: rows.slice(0, 50).map((r) => ({ ...r, client: r.clientId ? names.get(r.clientId) ?? null : null })), more: rows.length > 50 };
  }
}
