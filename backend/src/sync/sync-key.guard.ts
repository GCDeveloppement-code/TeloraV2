import { CanActivate, ExecutionContext, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { stored } from '../settings/store';
import { alert, plain } from '../alerts/discord';

// Synapse appelle Telora de serveur à serveur avec une clé de service, jamais
// avec un compte humain. La clé se règle dans Admin (chiffrée en base)
// ou dans le .env (SYNAPSE_SYNC_KEY), 32 caractères au moins ; on compare des empreintes de
// même longueur en temps constant.
const sha = (s: string) => createHash('sha256').update(s).digest();

@Injectable()
export class SyncKeyGuard implements CanActivate {
  private log = new Logger('Synchro');
  canActivate(ctx: ExecutionContext): boolean {
    const key = stored<string>('synapse.key') ?? process.env.SYNAPSE_SYNC_KEY ?? '';
    if (key.length < 32) throw new ServiceUnavailableException('Liaison Synapse non configurée sur Telora');
    const req = ctx.switchToHttp().getRequest();
    const got = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!got || !timingSafeEqual(sha(got), sha(key))) {
      this.log.warn(`Clé Synapse refusée depuis ${req.ip}`);
      void alert('security', 'LIAISON SYNAPSE', `Clé refusée depuis l’IP ${plain(req.ip, 45)}`, { once: `synapse ${req.ip}` });
      throw new UnauthorizedException();
    }
    return true;
  }
}
