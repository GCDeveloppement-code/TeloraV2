import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { authenticator } from 'otplib';
import { toDataURL } from 'qrcode';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { open, seal } from '../common/secret-box';
import { HOUR, MIN, num } from '../settings/store';
import type { AuthUser } from './auth.types';
import type { DisplayDto } from './dto';

// Réglables dans Admin, Sécurité.
const maxFails = () => num('auth.maxFails');
const lockMs = () => num('auth.lockMinutes') * MIN;
const sessionMs = () => num('auth.sessionHours') * HOUR;
// Empreinte factice : on verifie toujours un mot de passe, meme pour une
// adresse inconnue, pour que le temps de reponse ne revele pas qui a un compte.
let dummyHash: string | null = null;

authenticator.options = { window: 1 };

@Injectable()
export class AuthService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  static hashPassword(p: string) {
    return hash(p, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
  }

  async login(email: string, password: string, ip: string, ua: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
    dummyHash ??= await AuthService.hashPassword(randomBytes(16).toString('hex'));
    const locked = !!user?.lockedUntil && user.lockedUntil.getTime() > Date.now();
    const ok = await verify(user?.passwordHash ?? dummyHash, password).catch(() => false);

    if (!user || !user.active || locked || !ok) {
      let lock = false;
      if (user && !locked) {
        const fails = user.failedLogins + 1; lock = fails >= maxFails();
        await this.prisma.user.update({
          where: { id: user.id },
          data: { failedLogins: fails, lockedUntil: fails >= maxFails() ? new Date(Date.now() + lockMs()) : null },
        });
      }
      await this.audit.log({ actorId: user?.id, actorName: user?.name ?? email, action: 'Connexion refusée', ip, ok: false, after: locked ? { raison: 'compte verrouillé' } : undefined, alert: lock ? 'COMPTE BLOQUÉ' : undefined });
      // Un seul message pour tous les cas : rien ne dit si l'adresse existe.
      throw new UnauthorizedException('Adresse ou mot de passe incorrect');
    }

    await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });
    return { token: await this.openSession(user.id, ip, ua), next: user.totpEnabled ? 'code' : 'setup' as 'code' | 'setup' };
  }

  private async openSession(userId: string, ip: string, ua: string) {
    const token = randomBytes(32).toString('base64url');
    await this.prisma.session.create({
      data: { userId, tokenHash: createHash('sha256').update(token).digest('hex'), ip, userAgent: ua.slice(0, 300), expiresAt: new Date(Date.now() + sessionMs()) },
    });
    return token;
  }

  // Invitation : un lien inconnu, déjà utilisé ou expiré reçoit la même réponse.
  private async invited(token: string) {
    const user = await this.prisma.user.findUnique({ where: { inviteHash: createHash('sha256').update(token).digest('hex') } });
    if (!user || !user.active || !user.inviteExpiresAt || user.inviteExpiresAt.getTime() < Date.now()) throw new NotFoundException('Lien invalide ou expiré');
    return user;
  }
  async checkInvitation(token: string) {
    const u = await this.invited(token);
    return { name: u.name, email: u.email };
  }
  async acceptInvitation(token: string, password: string, ip: string, ua: string) {
    const u = await this.invited(token);
    if (password.toLowerCase().includes(u.email.split('@')[0].toLowerCase())) throw new BadRequestException('Le mot de passe ne doit pas contenir ton adresse');
    // L'empreinte est effacée dans la même écriture : le lien ne peut servir qu'une fois.
    const n = await this.prisma.user.updateMany({ where: { id: u.id, inviteHash: u.inviteHash }, data: { passwordHash: await AuthService.hashPassword(password), inviteHash: null, inviteExpiresAt: null, failedLogins: 0, lockedUntil: null } });
    if (n.count !== 1) throw new NotFoundException('Lien invalide ou expiré');
    await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Invitation acceptée, mot de passe choisi', ip });
    return { token: await this.openSession(u.id, ip, ua), next: 'setup' as const };
  }

  async setupTotp(u: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    if (user.totpEnabled) throw new HttpException('Double authentification déjà configurée', HttpStatus.CONFLICT);
    const secret = authenticator.generateSecret(20);
    await this.prisma.user.update({ where: { id: u.id }, data: { totpSecretEnc: seal(secret) } });
    const uri = authenticator.keyuri(user.email, 'Telora', secret);
    return { qr: await toDataURL(uri, { margin: 1, width: 220 }), secret };
  }

  async verifyTotp(u: AuthUser, code: string, ip: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    if (!user.totpSecretEnc) throw new UnauthorizedException('Configure d’abord la double authentification');
    const valid = authenticator.check(code, open(user.totpSecretEnc));
    if (!valid) {
      const fails = user.failedLogins + 1;
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: fails, lockedUntil: fails >= maxFails() ? new Date(Date.now() + lockMs()) : null } });
      if (fails >= maxFails()) await this.prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ actorId: user.id, actorName: user.name, action: 'Code de double authentification refusé', ip, ok: false, alert: fails >= maxFails() ? 'COMPTE BLOQUÉ' : undefined });
      throw new UnauthorizedException('Code incorrect');
    }
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { totpEnabled: true, failedLogins: 0, lastLoginAt: new Date() } }),
      this.prisma.session.update({ where: { id: u.sessionId }, data: { mfaPassed: true } }),
    ]);
    await this.audit.log({ actorId: user.id, actorName: user.name, action: user.totpEnabled ? 'Connexion' : 'Double authentification activée, connexion', ip });
  }

  // Confirmation d'une action sensible par un code frais, sans toucher à la session.
  // Les échecs comptent comme à la connexion : trop d'erreurs verrouillent le compte.
  async confirmCode(u: AuthUser, code: string, ip: string, what: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    if (!user.totpSecretEnc || !user.totpEnabled) throw new ForbiddenException('Double authentification non activée');
    if (!/^\d{6}$/.test(code) || !authenticator.check(code, open(user.totpSecretEnc))) {
      const fails = user.failedLogins + 1;
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: fails, lockedUntil: fails >= maxFails() ? new Date(Date.now() + lockMs()) : null } });
      if (fails >= maxFails()) await this.prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ actorId: user.id, actorName: user.name, action: `Code refusé : ${what}`, ip, ok: false, alert: fails >= maxFails() ? 'COMPTE BLOQUÉ' : undefined });
      throw new ForbiddenException('Code incorrect'); // 403 et non 401 : l'interface ne doit pas croire la session expirée
    }
    if (user.failedLogins) await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0 } });
  }

  async setDisplay(u: AuthUser, d: DisplayDto) {
    const { skin, ico, mode, txt, font, hc, air, under, calm, grand, noico } = d;
    const display = { skin, ico, mode, txt, font, hc, air, under, calm, grand, noico };
    await this.prisma.user.update({ where: { id: u.id }, data: { display } });
    return display;
  }

  async logout(u: AuthUser, ip: string) {
    await this.prisma.session.update({ where: { id: u.sessionId }, data: { revokedAt: new Date() } });
    await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Déconnexion', ip });
  }
}
