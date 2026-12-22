import { Body, Controller, Get, HttpCode, Post, Put, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { AcceptDto, CodeDto, DisplayDto, InviteDto, LoginDto } from './dto';
import { COOKIE, type AuthUser } from './auth.types';
import { HOUR, num } from '../settings/store';
import { CurrentUser, PreMfa, Public } from './decorators';

// Le cookie vit aussi longtemps que la session (page Admin, Sécurité).
const cookieOpts = () => ({ httpOnly: true, secure: true, sameSite: 'strict' as const, path: '/', maxAge: num('auth.sessionHours') * HOUR });

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.login(dto.email, dto.password, req.ip ?? '', String(req.headers['user-agent'] ?? ''));
    res.cookie(COOKIE, r.token, cookieOpts());
    return { next: r.next };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('invitation/check')
  @HttpCode(200)
  checkInvitation(@Body() dto: InviteDto) { return this.auth.checkInvitation(dto.token); }

  // Le lien choisit le mot de passe, puis la session ouverte ne permet QUE de
  // configurer la double authentification (comme après une première connexion).
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('invitation/accept')
  @HttpCode(200)
  async acceptInvitation(@Body() dto: AcceptDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.acceptInvitation(dto.token, dto.password, req.ip ?? '', String(req.headers['user-agent'] ?? ''));
    res.cookie(COOKIE, r.token, cookieOpts());
    return { next: r.next };
  }

  @PreMfa()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('totp/setup')
  @HttpCode(200)
  setup(@CurrentUser() u: AuthUser) { return this.auth.setupTotp(u); }

  @PreMfa()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('totp/verify')
  @HttpCode(200)
  async verify(@CurrentUser() u: AuthUser, @Body() dto: CodeDto, @Req() req: Request) {
    await this.auth.verifyTotp(u, dto.code, req.ip ?? '');
    return { ok: true };
  }

  @PreMfa()
  @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return { id: u.id, name: u.name, email: u.email, kind: u.kind, partnerId: u.partnerId, mfaPassed: u.mfaPassed, display: u.display ?? null };
  }

  // Chacun règle son propre affichage, et seulement le sien.
  @Put('display')
  display(@CurrentUser() u: AuthUser, @Body() dto: DisplayDto) { return this.auth.setDisplay(u, dto); }

  @PreMfa()
  @Post('logout')
  @HttpCode(200)
  async logout(@CurrentUser() u: AuthUser, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(u, req.ip ?? '');
    res.clearCookie(COOKIE, { path: '/', secure: true, sameSite: 'strict', httpOnly: true });
    return { ok: true };
  }
}
