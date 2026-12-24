import { BadRequestException, Body, Controller, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsObject, IsOptional, IsString, Length, Matches, MaxLength, ValidateNested } from 'class-validator';
import { Public } from '../auth/decorators';
import { SyncKeyGuard } from './sync-key.guard';
import { SyncService } from './sync.service';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
class PartnerDto {
  @IsString() @Matches(ID) synapseId: string;
  @IsString() @Length(2, 80) name: string;
  @IsOptional() @IsString() @Matches(/^#[0-9A-Fa-f]{6}$/) color?: string;
}
class EquipDto {
  @IsString() @MaxLength(40) mac: string;
  @IsOptional() @IsString() @MaxLength(64) serie?: string;
  @IsOptional() @IsString() @MaxLength(80) modele?: string;
  @IsOptional() @IsString() @MaxLength(20) role?: string;
}
class SiteDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{1,40}$/) id: string;
  @IsString() @Length(1, 120) nom: string;
  @IsObject() plan: any;
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => EquipDto) equipements?: EquipDto[];
}
class SyncClientDto {
  @IsString() @Length(2, 120) name: string;
  @IsString() @Length(1, 80) city: string;
  @IsOptional() @IsString() @MaxLength(25) mainNumber?: string | null;
  @ValidateNested() @Type(() => PartnerDto) partner: PartnerDto;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => SiteDto) sites: SiteDto[];
  @IsOptional() @IsString() @MaxLength(64) rev?: string;
  @IsOptional() @IsBoolean() remplacer?: boolean;
}

// Routes appelées par Synapse : pas de session, une clé de service (SyncKeyGuard).
// Contrat décrit dans docs/synapse.md. On peut y ajouter un champ ; en retirer un ou
// changer son sens demande une v2 servie à côté, pour ne jamais casser Synapse.
@Controller('sync/v1')
@Public()
@UseGuards(SyncKeyGuard)
export class SyncController {
  constructor(private sync: SyncService) {}
  private id(v: string) { if (!ID.test(v)) throw new BadRequestException('Identifiant Synapse invalide'); return v; }

  @Get('ping') ping() { return { ok: true, version: 1 }; }
  @Get('clients') list() { return this.sync.list(); }
  @Get('clients/:synapseId') read(@Param('synapseId') s: string) { return this.sync.read(this.id(s)); }
  @Put('clients/:synapseId') send(@Param('synapseId') s: string, @Body() b: SyncClientDto, @Req() r: Request) { return this.sync.send(this.id(s), b, r.ip ?? ''); }
}
