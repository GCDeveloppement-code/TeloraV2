import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { IsIn, IsString } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { ClockService } from './clock.service';
import { ZONE_IDS } from './clock';

// Liste fermée : seuls les fuseaux que Telora sait traduire pour chaque marque.
class ZoneDto { @IsString() @IsIn(ZONE_IDS, { message: 'Fuseau horaire non proposé' }) zone: string; }

// Heure des postes d'un client. Lecture pour tous ; chaque changement est tracé.
@Controller('clients/:id/devices')
export class ClockController {
  constructor(private clock: ClockService) {}
  private ip = (r: Request) => r.ip ?? '';

  @Get('clock') summary(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.clock.summary(u, id); }
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Put('clock') setZone(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: ZoneDto, @Req() r: Request) { return this.clock.setZone(u, id, b.zone, this.ip(r)); }
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('clock/apply') @HttpCode(200) apply(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() r: Request) { return this.clock.applyClient(u, id, this.ip(r)); }
  @Get(':dev/clock') device(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string) { return this.clock.device(u, id, dev); }
}
