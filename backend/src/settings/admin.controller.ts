import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsISO8601, IsObject, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { AdminService } from './admin.service';
import { WazoAdminService } from './wazo-admin.service';
import { WazoUpdateService } from './wazo-update.service';
import { WazoUpgradeService } from './wazo-upgrade.service';

const CODE = { message: 'Code à 6 chiffres attendu' };
class SaveDto {
  @IsObject() values: Record<string, unknown>; // contrôlées une à une par le catalogue
  @IsOptional() @IsObject() seen?: Record<string, unknown>;
  @IsOptional() @Matches(/^\d{6}$/, CODE) code?: string;
}
class CodeDto { @Matches(/^\d{6}$/, CODE) code: string; }
class UpgradeDto extends CodeDto { @IsISO8601({ strict: true }) at: string; @Matches(/^\d{2}\.\d{2}$/) to: string; }
class FeatureDto { @IsString() @MaxLength(12) code: string; @IsBoolean() enabled: boolean; }
class SectionDto {
  @IsObject() set: Record<string, unknown>;
  @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(64, { each: true }) del: string[];
}
class TestDto { @IsIn(['rps', 'synapse', 'discord']) what: 'rps' | 'synapse' | 'discord'; }

// Page Admin : réservée aux équipes GC (contrôlé dans chaque service), tout est tracé.
@Controller('admin')
export class AdminController {
  constructor(private admin: AdminService, private wz: WazoAdminService, private upd: WazoUpdateService, private upg: WazoUpgradeService) {}
  private ip = (r: Request) => r.ip ?? '';

  @Get('settings') read(@CurrentUser() u: AuthUser) { return this.admin.read(u); }
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Put('settings') save(@CurrentUser() u: AuthUser, @Body() b: SaveDto, @Req() r: Request) { return this.admin.save(u, b.values, b.seen ?? {}, b.code, this.ip(r)); }
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('synapse-key') @HttpCode(200) key(@CurrentUser() u: AuthUser, @Body() b: CodeDto, @Req() r: Request) { return this.admin.newSynapseKey(u, b.code, this.ip(r)); }
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('test') @HttpCode(200) test(@CurrentUser() u: AuthUser, @Body() b: TestDto) { return this.admin.test(u, b.what); }
  @Get('state') state(@CurrentUser() u: AuthUser) { return this.admin.state(u); }

  @Get('update') update(@CurrentUser() u: AuthUser) { return this.upd.view(u); }
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('update') @HttpCode(200) checkUpdate(@CurrentUser() u: AuthUser) { return this.upd.checkNow(u); }

  @Get('upgrade') upgrade(@CurrentUser() u: AuthUser) { return this.upg.view(u); }
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('upgrade') @HttpCode(200) planUpgrade(@CurrentUser() u: AuthUser, @Body() b: UpgradeDto, @Req() r: Request) { return this.upg.plan(u, b, this.ip(r)); }
  @Delete('upgrade') cancelUpgrade(@CurrentUser() u: AuthUser, @Req() r: Request) { return this.upg.cancel(u, this.ip(r)); }

  @Get('codes') codes(@CurrentUser() u: AuthUser) { return this.wz.codes(u); }
  @Put('codes/:id') setCode(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: FeatureDto, @Req() r: Request) { return this.wz.setCode(u, id, b, this.ip(r)); }
  @Get('server') server(@CurrentUser() u: AuthUser) { return this.wz.server(u); }
  @Put('server/:section') section(@CurrentUser() u: AuthUser, @Param('section') k: string, @Body() b: SectionDto, @Req() r: Request) { return this.wz.setSection(u, k, b.set, b.del, this.ip(r)); }
}
