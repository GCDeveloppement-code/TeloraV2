import { HOUR, num } from '../settings/store';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import type { AuthUser } from '../auth/auth.types';

// Comptes Telora. Seules les équipes GC créent des comptes (GC ou partenaire).
// Pas de mot de passe choisi par quelqu'un d'autre : on crée un lien à usage
// unique, valable 72 h, avec lequel la personne choisit son mot de passe puis
// active sa double authentification. Seule l'empreinte du lien est gardée.
export const inviteMs = () => num('auth.inviteHours') * HOUR;
export const sha = (t: string) => createHash('sha256').update(t).digest('hex');

@Injectable()
export class AccountsService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  private gc(u: AuthUser) { if (u.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC'); }
  private link(token: string) { return `${(process.env.APP_ORIGIN ?? '').replace(/\/$/, '')}/invitation#${token}`; }
  // Le mot de passe de départ est aléatoire et jamais communiqué : le compte ne
  // peut pas servir avant que la personne ait utilisé son lien.
  private async invite() {
    const token = randomBytes(32).toString('base64url');
    return { token, data: { inviteHash: sha(token), inviteExpiresAt: new Date(Date.now() + inviteMs()), passwordHash: await AuthService.hashPassword(randomBytes(32).toString('hex')) } };
  }

  async list(u: AuthUser) {
    this.gc(u);
    const rows = await this.prisma.user.findMany({ include: { partner: true }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] });
    return rows.map((r) => ({
      id: r.id, name: r.name, email: r.email, kind: r.kind, partner: r.partner ? { id: r.partner.id, name: r.partner.name, color: r.partner.color } : null,
      active: r.active, mfa: r.totpEnabled, lastLoginAt: r.lastLoginAt, createdAt: r.createdAt, me: r.id === u.id,
      pending: !!r.inviteHash, expired: !!r.inviteExpiresAt && r.inviteExpiresAt.getTime() < Date.now(),
    }));
  }

  async create(u: AuthUser, b: { name: string; email: string; kind: 'GC' | 'PARTNER'; partnerId?: string }, ip: string) {
    this.gc(u);
    const email = b.email.toLowerCase().trim(), name = b.name.trim();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('Un compte existe déjà avec cette adresse');
    let partner: { id: string; name: string } | null = null;
    if (b.kind === 'PARTNER') {
      if (!b.partnerId) throw new BadRequestException('Choisis le partenaire de ce compte');
      partner = await this.prisma.partner.findUnique({ where: { id: b.partnerId } });
      if (!partner) throw new BadRequestException('Partenaire introuvable');
    }
    const inv = await this.invite();
    const r = await this.prisma.user.create({ data: { email, name, kind: b.kind, partnerId: partner?.id ?? null, invitedBy: u.name, ...inv.data } });
    await this.audit.log({ alert: 'COMPTES', actorId: u.id, actorName: u.name, action: 'Compte créé', target: `${name} (${email})`, ip, after: { type: b.kind === 'GC' ? 'GC' : `Partenaire ${partner!.name}` } });
    return { id: r.id, link: this.link(inv.token), expiresAt: inv.data.inviteExpiresAt };
  }

  // Nouveau lien : sert aussi de réinitialisation (mot de passe, double authentification, sessions).
  async relink(u: AuthUser, id: string, ip: string) {
    this.gc(u);
    const r = await this.prisma.user.findUnique({ where: { id } });
    if (!r) throw new NotFoundException();
    const inv = await this.invite();
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { ...inv.data, invitedBy: u.name, totpEnabled: false, totpSecretEnc: null, failedLogins: 0, lockedUntil: null } }),
      this.prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.log({ alert: 'COMPTES', actorId: u.id, actorName: u.name, action: 'Nouveau lien d’accès (accès réinitialisé)', target: `${r.name} (${r.email})`, ip });
    return { id, link: this.link(inv.token), expiresAt: inv.data.inviteExpiresAt };
  }

  async setActive(u: AuthUser, id: string, active: boolean, ip: string) {
    this.gc(u);
    if (id === u.id && !active) throw new BadRequestException('Tu ne peux pas désactiver ton propre compte');
    const r = await this.prisma.user.findUnique({ where: { id } });
    if (!r) throw new NotFoundException();
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { active } }),
      ...(active ? [] : [this.prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } })]),
    ]);
    await this.audit.log({ alert: 'COMPTES', actorId: u.id, actorName: u.name, action: active ? 'Compte réactivé' : 'Compte désactivé', target: `${r.name} (${r.email})`, ip });
    return { ok: true };
  }
}
