import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Body, Controller, Delete, Get, Header, HttpCode, Logger, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { ArrayUnique, IsArray, IsBoolean, IsDefined, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import type { Request, Response } from 'express';
import { CurrentUser, PreMfa, Public } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';
import { ICOS, SKINS } from '../auth/dto';
import { WALL_MAX } from '../devices/wallpapers';
import { HOUR, num } from '../settings/store';
import { IsWeek } from './week.dto';
import { BLOCKS, LOGO_MAX, type Block } from './look';
import { PERIODS, type Kind, type Period, type Span } from './metrics';
import { Portal, PortalGuard } from './portal.guard';
import { PortalAccessService } from './portal-access.service';
import { PortalService } from './portal.service';
import { PORTAL_COOKIE, type PortalCtx } from './portal.types';

class LinkDto { @Matches(/^[A-Za-z0-9_-]{43}$/, { message: 'Lien invalide' }) token: string; }
class LoginDto extends LinkDto { @IsString() @Length(1, 200) password: string; }
class ChooseDto extends LinkDto { @IsString() @Length(12, 200, { message: 'Le mot de passe doit faire au moins 12 caractères' }) password: string; }
class CodeDto { @Matches(/^\d{6}$/, { message: 'Le code fait 6 chiffres' }) code: string; }
class ClosureDto {
  @IsString() @MaxLength(60) label: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Indiquez une date' }) from: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Indiquez une date' }) to: string;
}
class HoursDto { @IsWeek() days: number[][][]; @IsWeek() was: number[][][]; }
class ForwardDto { @IsIn(['ok', 'fwd', 'dnd']) mode: 'ok' | 'fwd' | 'dnd'; @IsOptional() @IsString() @MaxLength(30) number?: string; }
class PermsDto { @IsBoolean() stats: boolean; @IsBoolean() log: boolean; @IsBoolean() people: boolean; @IsBoolean() open: boolean; @IsBoolean() hours: boolean; @IsBoolean() exc: boolean; @IsBoolean() fwd: boolean; @IsBoolean() vm: boolean; @IsBoolean() miss: boolean; @IsBoolean() phone: boolean; @IsBoolean() look: boolean; }
class LookDto {
  @IsIn(SKINS) skin: string;
  @IsIn(ICOS) ico: string;
  @IsString() @MaxLength(40, { message: 'Le nom fait 40 caractères au plus' }) name: string;
  @IsArray() @ArrayUnique() @IsIn(BLOCKS, { each: true }) home: Block[];
}
class LogoDto { @IsString() @MaxLength(LOGO_MAX * 1.4) png: string; }
// phone absent : tous les téléphones.
class PhoneDto {
  @IsOptional() @Matches(/^[0-9a-f]{32}$/) phone?: string;
  @IsOptional() @IsString() @MaxLength(40) ring?: string;
  @IsOptional() @IsString() @MaxLength(60) wall?: string;
  @IsIn(['now', 'night']) apply: 'now' | 'night';
}
class WallDto { @IsString() @MaxLength(WALL_MAX * 1.4) jpg: string; }
const DATE = /^\d{4}-\d{2}-\d{2}$/, HALF = /^(?:(?:[01]\d|2[0-3]):[03]0|24:00)$/;
class PeriodDto implements Span {
  @IsIn([...PERIODS, 'custom']) period: Period;
  @ValidateIf((o) => o.period === 'custom') @Matches(DATE, { message: 'Indiquez une date' }) from?: string;
  @ValidateIf((o) => o.period === 'custom') @Matches(DATE, { message: 'Indiquez une date' }) to?: string;
  @IsOptional() @Matches(HALF, { message: 'Heure incorrecte' }) h1?: string;
  @IsOptional() @Matches(HALF, { message: 'Heure incorrecte' }) h2?: string;
}
class LogDto extends PeriodDto {
  @IsOptional() @IsIn(['in', 'out']) dir?: 'in' | 'out';
  @IsOptional() @IsIn(['ok', 'vm', 'no']) kind?: Kind;
  @IsOptional() @IsString() @MaxLength(60) q?: string;
}
class LogPageDto extends LogDto { @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000) page?: number; }
class AccessDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsDefined() @ValidateNested() @Type(() => PermsDto) perms?: PermsDto;
  @IsOptional() @Matches(/^$|^[^\s@<>"?&]{1,64}@[^\s@<>"?&]{1,120}\.[a-z]{2,24}$/i, { message: 'Adresse e-mail incorrecte' }) contactEmail?: string;
  @IsOptional() @Matches(/^$|^\+?[\d .]{4,20}$/, { message: 'Téléphone incorrect' }) contactPhone?: string;
}

const cookie = () => ({ httpOnly: true, secure: true, sameSite: 'strict' as const, path: '/' });
const setCookie = (res: Response, v: string) => res.cookie(PORTAL_COOKIE, v, { ...cookie(), maxAge: num('auth.sessionHours') * HOUR });

// Entrée de l'espace client : publique, avec un débit très limité.
@Public()
@Controller('portal')
export class PortalEntryController {
  constructor(private access: PortalAccessService) {}
  // connected : ce navigateur est déjà entré avec ce lien.
  @Throttle({ default: { limit: 20, ttl: 60_000 } }) @Post('check') @HttpCode(200) check(@Body() b: LinkDto, @Req() r: Request) { return this.access.check(b.token, String(r.cookies?.[PORTAL_COOKIE] ?? '')); }
  @Throttle({ default: { limit: 5, ttl: 60_000 } }) @Post('login') @HttpCode(200)
  async login(@Body() b: LoginDto, @Req() r: Request, @Res({ passthrough: true }) res: Response) {
    const s = await this.access.login(b.token, b.password, r.ip ?? '');
    setCookie(res, s.session);
    return { next: s.next };
  }
  @Throttle({ default: { limit: 5, ttl: 60_000 } }) @Post('password') @HttpCode(200)
  async choose(@Body() b: ChooseDto, @Req() r: Request, @Res({ passthrough: true }) res: Response) {
    const s = await this.access.choose(b.token, b.password, r.ip ?? '');
    setCookie(res, s.session);
    return { next: s.next };
  }
}

// L'espace client. @Public() écarte la session Telora ; PortalGuard exige celle du client.
// Aucune route ne prend d'identifiant de client.
@Public()
@UseGuards(PortalGuard)
@Controller('portal')
export class PortalController {
  constructor(private access: PortalAccessService, private portal: PortalService) {}
  @Get() @Header('Cache-Control', 'no-store') home(@Portal() p: PortalCtx) { return this.portal.home(p); }
  @PreMfa() @Throttle({ default: { limit: 5, ttl: 60_000 } }) @Post('totp/setup') @HttpCode(200) @Header('Cache-Control', 'no-store') setup(@Portal() p: PortalCtx) { return this.access.setupTotp(p); }
  @PreMfa() @Throttle({ default: { limit: 5, ttl: 60_000 } }) @Post('totp/verify') @HttpCode(200)
  async verify(@Portal() p: PortalCtx, @Body() b: CodeDto, @Res({ passthrough: true }) res: Response) { setCookie(res, await this.access.verifyTotp(p, b.code)); return { ok: true }; }
  @Post('logout') @HttpCode(200) async logout(@Portal() p: PortalCtx, @Res({ passthrough: true }) res: Response) { await this.access.logout(p); res.clearCookie(PORTAL_COOKIE, cookie()); return { ok: true }; }
  @Throttle({ default: { limit: 60, ttl: 60_000 } }) @Put('look') setLook(@Portal() p: PortalCtx, @Body() b: LookDto) { return this.portal.setLook(p, b); }
  @Delete('look') resetLook(@Portal() p: PortalCtx) { return this.portal.resetLook(p); }
  @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Put('logo') setLogo(@Portal() p: PortalCtx, @Body() b: LogoDto) { return this.portal.setLogo(p, b.png); }
  @Delete('logo') removeLogo(@Portal() p: PortalCtx) { return this.portal.setLogo(p, null); }
  // L'adresse porte l'empreinte de l'image : le navigateur de ce client peut la garder.
  @Get('logo') async logo(@Portal() p: PortalCtx, @Res() res: Response) {
    const data = await this.portal.logo(p);
    res.set({ 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400' });
    res.send(data);
  }
  @Post('close') @HttpCode(200) close(@Portal() p: PortalCtx) { return this.portal.close(p); }
  @Post('reopen') @HttpCode(200) reopen(@Portal() p: PortalCtx) { return this.portal.reopen(p); }
  @Post('closures') @HttpCode(200) add(@Portal() p: PortalCtx, @Body() b: ClosureDto) { return this.portal.addClosure(p, b); }
  @Delete('closures/:id') remove(@Portal() p: PortalCtx, @Param('id', ParseUUIDPipe) id: string) { return this.portal.removeClosure(p, id); }
  @Get('hours') @Header('Cache-Control', 'no-store') hours(@Portal() p: PortalCtx) { return this.portal.hours(p); }
  @Throttle({ default: { limit: 20, ttl: 60_000 } }) @Put('hours') setHours(@Portal() p: PortalCtx, @Body() b: HoursDto) { return this.portal.setHours(p, b.days, b.was); }
  @Get('forwards') @Header('Cache-Control', 'no-store') forwards(@Portal() p: PortalCtx) { return this.portal.forwards(p); }
  @Put('forwards/:uuid') setForward(@Portal() p: PortalCtx, @Param('uuid', ParseUUIDPipe) uuid: string, @Body() b: ForwardDto) { return this.portal.setForward(p, uuid, b); }
  @Get('messages') @Header('Cache-Control', 'no-store') messages(@Portal() p: PortalCtx) { return this.portal.messages(p); }
  @Get('messages/:vm/:msg/audio')
  async audio(@Portal() p: PortalCtx, @Param('vm', ParseIntPipe) vm: number, @Param('msg') msg: string, @Res() res: Response) {
    if (!/^[\w.-]{1,80}$/.test(msg)) throw new NotFoundException();
    const f = await this.portal.recording(p, vm, msg);
    res.set({ 'Content-Type': /^audio\/[\w.+-]+$/.test(f.type) ? f.type : 'audio/wav', 'Cache-Control': 'no-store', 'Content-Disposition': 'inline; filename="message.wav"' });
    res.send(f.body);
  }
  @Delete('messages/:vm/:msg')
  deleteMessage(@Portal() p: PortalCtx, @Param('vm', ParseIntPipe) vm: number, @Param('msg') msg: string) {
    if (!/^[\w.-]{1,80}$/.test(msg)) throw new NotFoundException();
    return this.portal.deleteMessage(p, vm, msg);
  }
  @Get('phones') @Header('Cache-Control', 'no-store') phones(@Portal() p: PortalCtx) { return this.portal.phones(p); }
  @Throttle({ default: { limit: 20, ttl: 60_000 } }) @Put('phones') choosePhones(@Portal() p: PortalCtx, @Body() b: PhoneDto) { return this.portal.choosePhones(p, b); }
  @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('walls') @HttpCode(200) addWall(@Portal() p: PortalCtx, @Body() b: WallDto) { return this.portal.addWall(p, b.jpg); }
  @Delete('walls/:id') removeWall(@Portal() p: PortalCtx, @Param('id') id: string) { return this.portal.removeWall(p, id); }
  @Get('missed') @Header('Cache-Control', 'no-store') missed(@Portal() p: PortalCtx) { return this.portal.missed(p); }
  @Throttle({ default: { limit: 40, ttl: 60_000 } }) @Get('stats') @Header('Cache-Control', 'no-store') stats(@Portal() p: PortalCtx, @Query() q: PeriodDto) { return this.portal.stats(p, q); }
  @Get('live') @Header('Cache-Control', 'no-store') live(@Portal() p: PortalCtx) { return this.portal.live(p); }
  @Throttle({ default: { limit: 90, ttl: 60_000 } }) @Get('log') @Header('Cache-Control', 'no-store') logPage(@Portal() p: PortalCtx, @Query() q: LogPageDto) { return this.portal.calls(p, q, q, q.page ?? 0); }
  @Throttle({ default: { limit: 6, ttl: 60_000 } }) @Get('log/export')
  async logExport(@Portal() p: PortalCtx, @Query() q: LogDto, @Res() res: Response) {
    const csv = await this.portal.exportCalls(p, q, q);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="appels.csv"' });
    // Coupure en route : la réponse est fermée sans fin propre, le navigateur signale l'échec.
    await pipeline(Readable.from(csv), res).catch((e) => new Logger('Espace client').warn(`Export interrompu : ${e.message}`));
  }
}

// Fond d'écran envoyé par un client, lu par ses téléphones (sans session) : son nom, tiré au
// hasard sur 128 bits, tient lieu de clé.
@Public()
@Controller('fonds')
export class WallController {
  constructor(private portal: PortalService) {}
  @SkipThrottle() @Get(':file') async file(@Param('file') file: string, @Res() res: Response) {
    const data = await this.portal.wall(file);
    res.set({ 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400' });
    res.send(data);
  }
}

// Gestion de l'accès, onglet Info de la fiche client. Équipes GC seulement (vérifié dans le service).
@Controller('clients/:id/portal')
export class PortalAdminController {
  constructor(private access: PortalAccessService) {}
  @Get() @Header('Cache-Control', 'no-store') view(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.access.view(u, id); }
  @Post() @HttpCode(200) @Header('Cache-Control', 'no-store') create(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() r: Request) { return this.access.create(u, id, r.ip ?? ''); }
  @Put() save(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: AccessDto, @Req() r: Request) { return this.access.save(u, id, b, r.ip ?? ''); }
  @Post('link') @HttpCode(200) @Header('Cache-Control', 'no-store') link(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() r: Request) { return this.access.renew(u, id, r.ip ?? ''); }
  @Delete('closures/:cid') removeClosure(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('cid', ParseUUIDPipe) cid: string, @Req() r: Request) { return this.access.removeClosure(u, id, cid, r.ip ?? ''); }
}
