import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { MIN, num } from '../settings/store';
import { COOKIE } from './auth.types';
import { PRE_MFA, PUBLIC } from './decorators';


@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private reflector: Reflector, private prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest();
    const raw: string | undefined = req.cookies?.[COOKIE];
    if (!raw || raw.length < 40) throw new UnauthorizedException();
    const tokenHash = createHash('sha256').update(raw).digest('hex');
    const s = await this.prisma.session.findUnique({ where: { tokenHash }, include: { user: true } });
    const now = Date.now();
    if (!s || s.revokedAt || s.expiresAt.getTime() < now || now - s.lastSeenAt.getTime() > num('auth.idleMinutes') * MIN || !s.user.active) {
      throw new UnauthorizedException();
    }
    const preMfaOk = this.reflector.getAllAndOverride<boolean>(PRE_MFA, [ctx.getHandler(), ctx.getClass()]);
    if (!s.mfaPassed && !preMfaOk) throw new UnauthorizedException('Double authentification requise');
    if (now - s.lastSeenAt.getTime() > 60_000) {
      await this.prisma.session.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
    }
    req.user = { id: s.user.id, name: s.user.name, email: s.user.email, kind: s.user.kind, partnerId: s.user.partnerId, sessionId: s.id, mfaPassed: s.mfaPassed, display: s.user.display ?? null };
    return true;
  }
}
