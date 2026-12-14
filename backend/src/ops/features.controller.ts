import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { KINDS, type Kind } from './features.rules';
import { FeaturesService } from './features.service';

// Formulaire commun des fonctions de service ; les règles propres à chaque type
// sont vérifiées par checkFeature (features.rules.ts).
export class FeatureDto {
  @IsString() @MaxLength(128) name: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsString() @MaxLength(10) ext?: string;
  @IsOptional() @IsString() @MaxLength(40) pin?: string;
  @IsOptional() @IsString() @MaxLength(40) adminPin?: string;
  @IsOptional() @IsInt() @Min(0) @Max(500) max?: number;
  @IsOptional() @IsBoolean() record?: boolean;
  @IsOptional() @IsBoolean() announce?: boolean;
  @IsOptional() @IsString() @MaxLength(128) moh?: string;
  @IsOptional() @IsString() @MaxLength(10) slotsStart?: string;
  @IsOptional() @IsString() @MaxLength(10) slotsEnd?: string;
  @IsOptional() @IsInt() @Min(0) @Max(3600) timeout?: number;
  @IsOptional() @IsBoolean() duplex?: boolean;
  @IsOptional() @IsString() @MaxLength(60) strategy?: string;
  @IsOptional() @IsString() @MaxLength(20) source?: string;
  @IsOptional() @IsIn(['allow', 'deny']) mode?: 'allow' | 'deny';
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(60, { each: true }) patterns?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(300) @IsString({ each: true }) users?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsInt({ each: true }) groups?: number[];
  @IsOptional() @IsArray() @ArrayMaxSize(300) @IsString({ each: true }) targets?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsInt({ each: true }) targetGroups?: number[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsInt({ each: true }) outcalls?: number[];
}

const kindOf = (k: string): Kind => { if (!(KINDS as readonly string[]).includes(k)) throw new NotFoundException(); return k as Kind; };
const fidOf = (f: string) => { if (!/^[0-9a-f-]{1,36}$/i.test(f)) throw new BadRequestException(); return f; };

class FaxDto { @IsOptional() @IsString() @MaxLength(20) num?: string; @IsString() @MaxLength(80) email: string; }

@Controller('clients/:id/features')
export class FeaturesController {
  constructor(private features: FeaturesService) {}

  @Post('fax') @HttpCode(200)
  faxNew(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: FaxDto, @Req() r: Request) { return this.features.faxSave(u, id, null, b, r.ip ?? ''); }
  @Put('fax/:fid')
  faxEdit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('fid') f: string, @Body() b: FaxDto, @Req() r: Request) { return this.features.faxSave(u, id, f, b, r.ip ?? ''); }
  @Delete('fax/:fid')
  faxDel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('fid') f: string, @Req() r: Request) { return this.features.faxDelete(u, id, f, r.ip ?? ''); }

  @Get('choices') choices(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.features.choices(u, id); }
  @Get(':kind/:fid') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('kind') k: string, @Param('fid') f: string) { return this.features.get(u, id, kindOf(k), fidOf(f)); }
  @Post(':kind') @HttpCode(200)
  create(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('kind') k: string, @Body() b: FeatureDto, @Req() r: Request) { return this.features.create(u, id, kindOf(k), b, r.ip ?? ''); }
  @Put(':kind/:fid')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('kind') k: string, @Param('fid') f: string, @Body() b: FeatureDto, @Req() r: Request) { return this.features.update(u, id, kindOf(k), fidOf(f), b, r.ip ?? ''); }
  @Delete(':kind/:fid')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('kind') k: string, @Param('fid') f: string, @Req() r: Request) { return this.features.delete(u, id, kindOf(k), fidOf(f), r.ip ?? ''); }
}
