import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { OUT_PREFIXES, PRESETS } from './raccordement.rules';
import { CODECS } from './trunk.rules';
import { RaccordementService } from './raccordement.service';

// Validation stricte de tout ce qui part vers Wazo : la téléphonie est très
// ciblée par la fraude. Les contrôles métier (motifs à risque, liste blanche
// des options PJSIP par section, cohérence) sont refaits dans le service.
const HOST = /^[A-Za-z0-9.-]{0,253}$/;
const USER = /^[A-Za-z0-9._+-]{0,64}$/;
const LABEL = /^[\p{L}\p{N} ._'()+-]{0,64}$/u;
const PHONE = /^[0-9+ .()-]{0,25}$/;

// Option PJSIP avancée : clé connue (contrôlée par section dans le service),
// valeur sur une ligne, longueur bornée.
class OptDto {
  @IsString() @Matches(/^[a-z0-9_]{1,40}$/, { message: 'Avancé : nom d’option invalide' }) k: string;
  @IsString() @MaxLength(255) @Matches(/^[^\r\n]*$/, { message: 'Avancé : une valeur tient sur une ligne' }) v: string;
}
class OptsDto {
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptDto) endpoint?: OptDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptDto) aor?: OptDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptDto) auth?: OptDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptDto) outbound_auth?: OptDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptDto) registration?: OptDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptDto) registration_outbound_auth?: OptDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => OptDto) identify?: OptDto[];
}
class TrunkDto {
  @IsString() @Matches(/^[a-z0-9-]{2,32}$/) model: string; // existence vérifiée par checkTrunk
  @IsOptional() @IsString() @Matches(LABEL, { message: 'Nom : 2 à 64 lettres, chiffres, espaces' }) label?: string;
  @IsOptional() @IsString() @Matches(USER, { message: 'Identifiant SIP : lettres, chiffres, point, tiret, + ou _' }) username?: string;
  @IsOptional() @IsString() @Matches(USER, { message: 'Identifiant d’authentification : lettres, chiffres, point, tiret, + ou _' }) authUser?: string;
  @IsOptional() @IsString() @MaxLength(128) password?: string;
  @IsOptional() @IsString() @Matches(PHONE, { message: 'Numéro du trunk : chiffres seulement' }) number?: string;
  @IsOptional() @IsString() @Matches(PHONE, { message: 'Numéro présenté : chiffres seulement' }) callerId?: string;
  @IsString() @Matches(HOST, { message: 'Serveur : nom d’hôte ou adresse IP' }) host: string;
  @IsInt() @Min(1) @Max(65535) port: number;
  @IsIn(['udp', 'tcp', 'tls']) transport: 'udp' | 'tcp' | 'tls';
  @IsOptional() @IsString() @Matches(HOST, { message: 'Domaine SIP : nom d’hôte' }) domain?: string;
  @IsOptional() @IsString() @Matches(HOST, { message: 'Proxy sortant : nom d’hôte' }) proxy?: string;
  @IsOptional() @IsString() @Matches(HOST, { message: 'Proxy de secours : nom d’hôte' }) proxy2?: string;
  @IsBoolean() register: boolean;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(8) @IsIn(CODECS, { each: true }) codecs: string[];
  @IsIn(['+E164', 'E164', 'national']) cidFormat: '+E164' | 'E164' | 'national';
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{1,79}$/) context?: string; // nom généré par Wazo (ctx-…-incall-<uuid>), 79 au plus pour Asterisk
  @IsOptional() @IsArray() @ArrayMaxSize(4) @IsString({ each: true }) @Matches(/^[A-Za-z0-9-]{1,40}$/, { each: true }) templates?: string[];
  @IsOptional() @ValidateNested() @Type(() => OptsDto) opts?: OptsDto;
}
class PatternDto {
  @IsString() @MaxLength(41) exten: string;
  @IsInt() @Min(0) @Max(10) strip: number;
  @IsString() @Matches(/^[0-9]{0,8}$/) ext: string;
}
class OutcallDto {
  @IsString() @Matches(/^[\p{L}\p{N} ._'()-]{2,64}$/u, { message: 'Nom : 2 à 64 lettres, chiffres, espaces' }) name: string;
  @IsBoolean() enabled: boolean;
  @IsArray() @ArrayMaxSize(10) @IsIn(PRESETS.map((p) => p.k), { each: true }) presets: string[];
  @IsIn(OUT_PREFIXES) outPrefix: string;
  @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => PatternDto) custom: PatternDto[];
  @IsOptional() @IsString() @Matches(PHONE) callerId?: string;
  @IsArray() @ArrayMaxSize(5) @IsInt({ each: true }) @Min(1, { each: true }) trunkIds: number[];
}
class OrderDto { @IsArray() @ArrayMaxSize(5) @IsInt({ each: true }) @Min(1, { each: true }) trunkIds: number[]; }
class AllowDto { @IsBoolean() enabled: boolean; @IsOptional() @IsString() @MaxLength(300) reason?: string; }
class TestDto { @IsOptional() @IsString() @Matches(/^[0-9+ .()-]{2,25}$/, { message: 'Numéro à tester : chiffres seulement' }) number?: string; }

// Trunk d'un client (GC seulement) : trunks, sorties, test.
@Controller('clients/:id/raccordement')
export class RaccordementController {
  constructor(private r: RaccordementService) {}
  private ip = (q: Request) => q.ip ?? '';

  @Get()
  read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.r.read(u, id); }

  @Post('trunks/apercu') @HttpCode(200)
  preview(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: TrunkDto) { return this.r.preview(u, id, b); }
  @Post('trunks') @HttpCode(200)
  createTrunk(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: TrunkDto, @Req() q: Request) { return this.r.createTrunk(u, id, b, this.ip(q)); }
  @Put('trunks/:tid')
  updateTrunk(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('tid', ParseIntPipe) tid: number, @Body() b: TrunkDto, @Req() q: Request) { return this.r.updateTrunk(u, id, tid, b, this.ip(q)); }
  @Delete('trunks/:tid')
  deleteTrunk(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('tid', ParseIntPipe) tid: number, @Req() q: Request) { return this.r.deleteTrunk(u, id, tid, this.ip(q)); }

  @Post('sorties') @HttpCode(200)
  createOutcall(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: OutcallDto, @Req() q: Request) { return this.r.saveOutcall(u, id, null, b, this.ip(q)); }
  @Put('sorties/:oid')
  updateOutcall(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('oid', ParseIntPipe) oid: number, @Body() b: OutcallDto, @Req() q: Request) { return this.r.saveOutcall(u, id, oid, b, this.ip(q)); }
  @Put('sorties/:oid/trunks')
  order(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('oid', ParseIntPipe) oid: number, @Body() b: OrderDto, @Req() q: Request) { return this.r.reorder(u, id, oid, b.trunkIds, this.ip(q)); }
  @Delete('sorties/:oid')
  deleteOutcall(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('oid', ParseIntPipe) oid: number, @Req() q: Request) { return this.r.deleteOutcall(u, id, oid, this.ip(q)); }

  @Put('autorisations/:kind')
  allow(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('kind') kind: string, @Body() b: AllowDto, @Req() q: Request) {
    if (kind !== 'premium' && kind !== 'world') throw new NotFoundException();
    return this.r.setAllow(u, id, kind, b.enabled, b.reason, this.ip(q));
  }

  @Post('test') @HttpCode(200)
  test(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: TestDto, @Req() q: Request) { return this.r.test(u, id, b.number, this.ip(q)); }
  @Post('reparer') @HttpCode(200)
  repair(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() q: Request) { return this.r.repair(u, id, this.ip(q)); }
}
