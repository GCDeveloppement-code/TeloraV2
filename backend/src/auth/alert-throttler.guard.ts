import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';
import { alert, plain } from '../alerts/discord';

// Limiteur de débit habituel ; un dépassement sur la connexion prévient aussi le salon sécurité.
@Injectable()
export class AlertThrottlerGuard extends ThrottlerGuard {
  protected async throwThrottlingException(ctx: ExecutionContext, d: ThrottlerLimitDetail): Promise<void> {
    const req = ctx.switchToHttp().getRequest(); const path = String(req.path ?? '');
    if (/^\/api\/(auth\/(login|totp|invitation)|portal\/(login|check|password|totp))/.test(path)) {
      const email = typeof req.body?.email === 'string' ? `, compte visé : ${plain(req.body.email, 80)}` : '';
      void alert('security', 'FORCE BRUTE', `IP ${plain(req.ip, 45)} bloquée une minute : plus de ${d.limit} essais sur ${path.replace('/api', '')}${email}`, { once: `brute ${req.ip}` });
    }
    return super.throwThrottlingException(ctx, d);
  }
}
