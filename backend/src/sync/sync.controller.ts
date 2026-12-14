import { BadRequestException, Body, Controller, Param, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsObject, IsOptional, IsString, Length, Matches, MaxLength, ValidateNested } from 'class-validator';
import { Public } from '../auth/decorators';
import { SyncKeyGuard } from './sync-key.guard';
import { SyncService } from './sync.service';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
class PartnerDto {
  @IsString() @Matches(ID) synapseId: string;
  @IsString() @Length(2, 80) name: string;
  @IsOptional() @IsString() @Matches(/^#[0-9A-Fa-f]{6}$/) color?: string;
}
class SiteDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{1,40}$/) id: string;
  @IsString() @Length(1, 120) nom: string;
  @IsObject() plan: any;
}
class SyncClientDto {
  @IsString() @Length(2, 120) name: string;
  @IsString() @Length(1, 80) city: string;
  @IsOptional() @IsString() @MaxLength(25) mainNumber?: string;
  @IsOptional() @IsString() @MaxLength(500) internalNote?: string;
  @ValidateNested() @Type(() => PartnerDto) partner: PartnerDto;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => SiteDto) sites: SiteDto[];
}

// Routes appelées par Synapse : pas de session, une clé de service (SyncKeyGuard).
@Controller('sync')
@Public()
@UseGuards(SyncKeyGuard)
export class SyncController {
  constructor(private sync: SyncService) {}

  // Bouton « Telora » d'un plan d'appels : rejouable, l'identifiant Synapse du client sert de clé.
  @Put('clients/:synapseId')
  importClient(@Param('synapseId') synapseId: string, @Body() b: SyncClientDto, @Req() r: Request) {
    if (!ID.test(synapseId)) throw new BadRequestException('Identifiant Synapse invalide');
    return this.sync.importClient(synapseId, b, r.ip ?? '');
  }
}
