import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ArrayMaxSize, IsArray, IsIn, IsObject, IsOptional } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { MAX_RAW } from './phone-settings';
import { SettingsService, type Apply } from './settings.service';

// Les valeurs sont vérifiées une à une par le catalogue (phone-settings.ts) :
// réglage inconnu, valeur hors liste ou clé brute interdite = refus.
class SettingsDto {
  @IsOptional() @IsObject() set?: Record<string, unknown>;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_RAW) raw?: unknown[];
  @IsIn(['now', 'night'], { message: 'Application : maintenant ou cette nuit' }) apply: Apply;
}

// Réglages des postes (comptes GC). Chaque enregistrement est tracé avec ses changements.
@Controller('clients/:id/devices')
export class SettingsController {
  constructor(private settings: SettingsService) {}
  private ip = (r: Request) => r.ip ?? '';

  @Get('settings/catalog') catalog() { return this.settings.catalog(); }
  @Get('settings') client(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.settings.client(u, id); }
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Put('settings') saveClient(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: SettingsDto, @Req() r: Request) { return this.settings.saveClient(u, id, b, this.ip(r)); }
  @Get(':dev/settings') device(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string) { return this.settings.deviceSettings(u, id, dev); }
  @Get(':dev/sync') sync(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string) { return this.settings.syncState(u, id, dev); }
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Put(':dev/settings') saveDevice(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string, @Body() b: SettingsDto, @Req() r: Request) { return this.settings.saveDevice(u, id, dev, b, this.ip(r)); }
}
