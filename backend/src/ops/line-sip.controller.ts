import { Body, Controller, Get, Param, ParseIntPipe, ParseUUIDPipe, Put, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ArrayMaxSize, IsArray, IsObject, IsOptional, IsString, Matches } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import type { LSec, Row } from './line-sip.rules';
import { LineSipService } from './line-sip.service';

// Options vérifiées une à une par checkLineInput (liste blanche, valeurs).
class LineSipDto {
  @IsOptional() @IsObject() opts?: Partial<Record<LSec, Row[]>>;
  @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) codecs: string[];
  @IsOptional() @IsString() @Matches(/^[0-9a-f-]{36}$/i, { message: 'Transport inconnu' }) transport?: string | null;
}

@Controller('clients/:id/lines/:line/sip')
export class LineSipController {
  constructor(private lines: LineSipService) {}
  @Get() read(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('line', ParseIntPipe) line: number) { return this.lines.read(u, id, line); }
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Put() save(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('line', ParseIntPipe) line: number, @Body() b: LineSipDto, @Req() r: Request) {
    return this.lines.save(u, id, line, b, r.ip ?? '');
  }
}
