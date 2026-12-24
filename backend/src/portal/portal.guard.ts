import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PortalAccessService } from './portal-access.service';
import { PRE_MFA } from '../auth/decorators';
import { PORTAL_COOKIE, type PortalCtx } from './portal.types';

// Garde de l'espace client. Le cookie de Telora n'y donne aucun droit, et
// celui de l'espace client n'ouvre aucune route de Telora.
@Injectable()
export class PortalGuard implements CanActivate {
  constructor(private access: PortalAccessService, private reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const p = await this.access.session(String(req.cookies?.[PORTAL_COOKIE] ?? ''), req.ip ?? '', !!this.reflector.get<boolean>(PRE_MFA, ctx.getHandler()));
    if (!p) throw new UnauthorizedException();
    req.portal = p;
    return true;
  }
}
export const Portal = createParamDecorator((_d: unknown, ctx: ExecutionContext): PortalCtx => ctx.switchToHttp().getRequest().portal);
