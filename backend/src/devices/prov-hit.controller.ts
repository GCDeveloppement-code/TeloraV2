import { Controller, Headers, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { Public } from '../auth/decorators';
import { ProvHitService } from './prov-hit.service';

// Appelée par le nginx de l'hôte (mirror de deploy/nginx-prov.conf), jamais par un
// navigateur. Protégée par PROV_HIT_SECRET ; nginx-telora.conf la bloque en public.
@Controller('internal/prov-hit')
export class ProvHitController {
  constructor(private hits: ProvHitService) {}

  @Public() @SkipThrottle() @Post() @HttpCode(204)
  async hit(@Headers('x-prov-secret') secret: string | undefined, @Headers('x-prov-uri') uri: string | undefined) {
    const want = process.env.PROV_HIT_SECRET ?? '';
    const a = Buffer.from(String(secret ?? '')), b = Buffer.from(want);
    if (!want || a.length !== b.length || !timingSafeEqual(a, b)) throw new NotFoundException();
    await this.hits.record(uri ?? '');
  }
}
