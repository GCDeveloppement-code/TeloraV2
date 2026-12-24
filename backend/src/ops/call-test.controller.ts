import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Matches } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { CallTestService } from './call-test.service';

class RouteDto { @Matches(/^n\d{1,10}$/, { message: 'Numéro pas encore publié : publie d’abord le brouillon' }) num: string; }
class KeyDto { @Matches(/^[0-9*#]$/, { message: 'Touche inconnue' }) digit: string; }

@Controller('clients/:id/essais')
export class CallTestController {
  constructor(private tests: CallTestService) {}

  // Toujours un objet : une réponse vide ne serait pas du JSON.
  @Get()
  async read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return { test: await this.tests.read(u, id) }; }
  @Post('poste/:lineId') @HttpCode(200)
  async ring(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('lineId', ParseIntPipe) lineId: number, @Req() r: Request) { return { test: await this.tests.ring(u, id, lineId, r.ip ?? '') }; }
  @Post('route') @HttpCode(200)
  async route(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: RouteDto, @Req() r: Request) { return { test: await this.tests.route(u, id, b.num, r.ip ?? '') }; }
  @Post('touche') @HttpCode(200)
  async key(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: KeyDto) { return { test: await this.tests.keys(u, id, b.digit) }; }
  @Delete()
  async stop(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return { test: await this.tests.stop(u, id) }; }
}
