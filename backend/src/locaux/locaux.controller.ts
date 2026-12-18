import { Body, Controller, Delete, Get, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ArrayMaxSize, IsArray, IsInt, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { LocauxService } from './locaux.service';

class BuildingsDto {
  @IsOptional() @IsString() @Matches(/^[\w-]{3,60}$/) banKey?: string;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) lng?: number;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number;
}
class SaveDto {
  @IsOptional() @IsString() @MaxLength(200) address?: string | null;
  @IsOptional() @IsString() @Matches(/^[\w-]{3,60}$/) banKey?: string | null;
  @IsOptional() @IsNumber() lng?: number | null;
  @IsOptional() @IsNumber() lat?: number | null;
  @IsOptional() @IsString() @Matches(/^[A-Z0-9]{4,24}$/) rnbId?: string | null;
  @IsOptional() @IsString() @Matches(/^[A-Z0-9_]{4,40}$/) bdtopoId?: string | null;
  @IsOptional() @IsObject() footprint?: unknown;
  @IsOptional() @IsNumber() @Min(0) @Max(400) heightM?: number | null;
  @IsInt() @Min(1) @Max(80) levels: number;
  @IsObject() data: unknown;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(120, { each: true }) changes?: string[];
}

// BETA « Locaux » : plan des bureaux de chaque site d'un client. Même cloisonnement que
// la fiche client (un partenaire ne voit que ses clients), chaque changement est tracé.
@Controller('clients/:id/locaux')
export class LocauxController {
  constructor(private locaux: LocauxService) {}
  private ip = (r: Request) => r.ip ?? '';

  @Get() get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.locaux.get(u, id); }

  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @Get('adresses') search(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('q') q = '') { return this.locaux.search(u, id, q); }

  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @Post('batiments') buildings(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: BuildingsDto) { return this.locaux.buildings(u, id, b); }

  @Put(':site') save(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('site') site: string, @Body() b: SaveDto, @Req() r: Request) {
    return this.locaux.save(u, id, site, b, this.ip(r));
  }
  @Delete(':site') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('site') site: string, @Req() r: Request) {
    return this.locaux.remove(u, id, site, this.ip(r));
  }

  // Plan d'évacuation d'un niveau : image brute (application/octet-stream), 8 Mo au plus.
  @Put(':site/plans/:level') putImage(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('site') site: string, @Param('level', ParseIntPipe) level: number, @Body() body: Buffer, @Req() r: Request) {
    return this.locaux.putImage(u, id, site, level, body, this.ip(r));
  }
  @Get(':site/plans/:level')
  async image(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('site') site: string, @Param('level', ParseIntPipe) level: number, @Res() res: Response) {
    const img = await this.locaux.getImage(u, id, site, level);
    res.set({ 'Content-Type': img.mime, 'Cache-Control': 'private, max-age=86400', 'Content-Disposition': 'inline' });
    res.send(Buffer.from(img.bytes));
  }
  @Delete(':site/plans/:level') delImage(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('site') site: string, @Param('level', ParseIntPipe) level: number, @Req() r: Request) {
    return this.locaux.delImage(u, id, site, level, this.ip(r));
  }
}
