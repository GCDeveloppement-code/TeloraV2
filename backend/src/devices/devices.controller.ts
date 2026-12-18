import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { DevicesService } from './devices.service';
import { PHONE_MODELS } from './models.catalog';

class CodeDto { @Matches(/^\d{6}$/, { message: 'Code à 6 chiffres attendu' }) code: string; }
class PrepareDto {
  @IsString() @MaxLength(32) mac: string;
  @IsOptional() @IsString() @MaxLength(64) sn?: string;
  @IsOptional() @IsString() @MaxLength(80) model?: string;
  @IsOptional() @IsInt() @Min(1) lineId?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(250) handsets?: unknown[];
  @IsOptional() @IsArray() @ArrayMaxSize(250) bases?: unknown[];
}
class BorneDto {
  @IsArray() @ArrayMaxSize(250) handsets: unknown[];
  @IsOptional() @IsArray() @ArrayMaxSize(250) bases?: unknown[];
}
class ReplaceDto {
  @IsOptional() @Matches(/^[0-9a-f]{32}$/, { message: 'Poste de remplacement introuvable' }) deviceId?: string;
  @IsOptional() @IsString() @MaxLength(32) mac?: string;
  @IsOptional() @IsBoolean() removeOld?: boolean;
}
class DissociateDto { @IsOptional() @IsInt() @Min(1) lineId?: number; }
class ConfirmDto { @IsString() @MaxLength(32) confirm: string; }

@Controller('clients/:id/devices')
export class DevicesController {
  constructor(private devices: DevicesService) {}
  private ip = (r: Request) => r.ip ?? '';

  @Get('models') models() { return PHONE_MODELS; }
  @Get('provisioning') provisioning(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.devices.provisioning(u, id); }
  @Post() @HttpCode(200) prepare(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: PrepareDto, @Req() r: Request) { return this.devices.prepare(u, id, b, this.ip(r)); }
  @Get(':dev/access') access(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string) { return this.devices.access(u, id, dev); }
  @Post(':dev/secure') @HttpCode(200) secure(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string, @Req() r: Request) { return this.devices.secure(u, id, dev, this.ip(r)); }
  @Get(':dev/borne') borne(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string) { return this.devices.borne(u, id, dev); }
  @Put(':dev/borne') saveBorne(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string, @Body() b: BorneDto, @Req() r: Request) { return this.devices.saveBorne(u, id, dev, b, this.ip(r)); }
  @Get(':dev/candidates') candidates(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string) { return this.devices.candidates(u, id, dev); }
  @Post(':dev/dissociate') @HttpCode(200) dissociate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string, @Body() b: DissociateDto, @Req() r: Request) { return this.devices.dissociate(u, id, dev, this.ip(r), b?.lineId); }
  @Post(':dev/replace') @HttpCode(200) replace(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string, @Body() b: ReplaceDto, @Req() r: Request) { return this.devices.replace(u, id, dev, b, this.ip(r)); }
  @Delete(':dev') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string, @Body() b: ConfirmDto, @Req() r: Request) { return this.devices.remove(u, id, dev, b.confirm, this.ip(r)); }
  // Consultation du mot de passe : code frais obligatoire, 5 essais par minute.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post(':dev/reveal') @HttpCode(200) reveal(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string, @Body() b: CodeDto, @Req() r: Request) { return this.devices.reveal(u, id, dev, b.code, this.ip(r)); }
}
