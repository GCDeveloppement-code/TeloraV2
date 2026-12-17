import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { RpsService } from './rps.service';

// État RPS d'un poste et renvoi manuel (comptes GC). Aucune clé ne transite ici.
@Controller('clients/:id/rps')
export class RpsController {
  constructor(private rps: RpsService) {}

  @Get(':dev') state(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string) { return this.rps.view(u, id, dev); }
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':dev/resend') @HttpCode(200) resend(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string, @Req() r: Request) { return this.rps.resend(u, id, dev, r.ip ?? ''); }
}
