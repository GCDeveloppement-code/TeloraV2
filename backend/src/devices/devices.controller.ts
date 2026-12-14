import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { DevicesService } from './devices.service';

class CodeDto { @Matches(/^\d{6}$/, { message: 'Code à 6 chiffres attendu' }) code: string; }
class PrepareDto {
  @IsString() @MaxLength(32) mac: string;
  @IsOptional() @IsString() @MaxLength(64) sn?: string;
  @IsOptional() @IsString() @MaxLength(80) model?: string;
  @IsOptional() @IsInt() @Min(1) lineId?: number;
}

@Controller('clients/:id/devices')
export class DevicesController {
  constructor(private devices: DevicesService) {}
  private ip = (r: Request) => r.ip ?? '';

  @Get('provisioning') provisioning(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.devices.provisioning(u, id); }
  @Post() @HttpCode(200) prepare(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: PrepareDto, @Req() r: Request) { return this.devices.prepare(u, id, b, this.ip(r)); }
  @Get(':dev/access') access(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string) { return this.devices.access(u, id, dev); }
  @Post(':dev/secure') @HttpCode(200) secure(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string, @Req() r: Request) { return this.devices.secure(u, id, dev, this.ip(r)); }
  // Consultation du mot de passe : code frais obligatoire, 5 essais par minute.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post(':dev/reveal') @HttpCode(200) reveal(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('dev') dev: string, @Body() b: CodeDto, @Req() r: Request) { return this.devices.reveal(u, id, dev, b.code, this.ip(r)); }
}
