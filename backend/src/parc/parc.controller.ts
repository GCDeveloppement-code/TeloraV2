import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, Matches } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { MAX_NIGHT, ParcService, type ParcAction } from './parc.service';

class ActDto {
  @IsIn(['send', 'reboot', 'night', 'update'], { message: 'Action inconnue' }) action: ParcAction;
  @IsArray() @ArrayMinSize(1, { message: 'Aucun poste choisi' }) @ArrayMaxSize(MAX_NIGHT, { message: `${MAX_NIGHT} postes au plus à la fois` }) @Matches(/^[0-9a-f]{32}$/, { each: true, message: 'Poste inconnu' }) ids: string[];
}

@Controller('parc')
export class ParcController {
  constructor(private parc: ParcService) {}
  @Get() view(@CurrentUser() u: AuthUser) { return this.parc.view(u); }
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Post('actions') @HttpCode(200) act(@CurrentUser() u: AuthUser, @Body() b: ActDto, @Req() r: Request) { return this.parc.act(u, b.action, b.ids, r.ip ?? ''); }
}
