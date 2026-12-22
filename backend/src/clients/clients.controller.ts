import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { ClientsService } from './clients.service';
import { DirectoryService } from './directory.service';
import { stored } from '../settings/store';
import { SYNAPSE_ID } from './partners.controller';

const DEV = /^[a-f0-9]{32}$/;

class CreateClientDto {
  @IsString() @Length(2, 120) name: string;
  @IsString() @Length(1, 80) city: string;
  @IsUUID() partnerId: string;
  @IsOptional() @IsString() @MaxLength(25) mainNumber?: string;
  @IsOptional() @IsString() @MaxLength(500) internalNote?: string;
  @IsOptional() @IsString() @Matches(SYNAPSE_ID) synapseId?: string;
}
class UpdateClientDto {
  @IsOptional() @IsString() @Length(2, 120) name?: string;
  @IsOptional() @IsString() @Length(1, 80) city?: string;
  @IsOptional() @IsUUID() partnerId?: string;
  @IsOptional() @IsString() @MaxLength(25) mainNumber?: string;
  @IsOptional() @IsString() @MaxLength(500) internalNote?: string;
  @IsOptional() @IsString() @Matches(SYNAPSE_ID) synapseId?: string;
}

// Lien vers la fiche Synapse, si le client y est rattaché. Modèle d'adresse dans
// Admin (Liaisons) ou SYNAPSE_CLIENT_URL, par exemple https://synapse.exemple.fr/clients/{id}
export function synapseUrl(synapseId: string | null) {
  const tpl = stored<string>('synapse.url') ?? process.env.SYNAPSE_CLIENT_URL;
  return synapseId && tpl?.includes('{id}') ? tpl.replace('{id}', encodeURIComponent(synapseId)) : null;
}

@Controller('clients')
export class ClientsController {
  constructor(private clients: ClientsService, private dir: DirectoryService) {}

  @Get() list(@CurrentUser() u: AuthUser) { return this.clients.list(u); }

  @Post() @HttpCode(200)
  create(@CurrentUser() u: AuthUser, @Body() b: CreateClientDto, @Req() r: Request) { return this.dir.createClient(u, b, r.ip ?? ''); }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: UpdateClientDto, @Req() r: Request) { return this.dir.updateClient(u, id, b, r.ip ?? ''); }

  @Get(':id')
  async one(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const c = await this.clients.get(u, id);
    const gc = u.kind === 'GC';
    return {
      id: c.id, name: c.name, city: c.city, mainNumber: c.mainNumber, partner: { id: c.partner.id, name: c.partner.name, color: c.partner.color },
      internalNote: gc ? c.internalNote : null, synapseId: gc ? c.synapseId : null, synapseUrl: gc ? synapseUrl(c.synapseId) : null,
      synapseImport: gc ? ((c.meta as any)?.synapse ?? null) : null, sites: (c.meta as any)?.sites ?? [],
    };
  }

  @Get(':id/postes') postes(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.clients.postes(u, id); }
  @Get(':id/utilisateurs') users(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.clients.users(u, id); }

  @Post(':id/postes/:deviceId/:action')
  @HttpCode(200)
  action(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('deviceId') deviceId: string, @Param('action') action: string, @Req() req: Request) {
    if (!DEV.test(deviceId) || !['synchronize', 'autoprov'].includes(action)) return { ok: false };
    return this.clients.deviceAction(u, id, deviceId, action as 'synchronize' | 'autoprov', req.ip ?? '');
  }
}
