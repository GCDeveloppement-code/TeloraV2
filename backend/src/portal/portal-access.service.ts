import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { verify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import { authenticator } from 'otplib';
import { toDataURL } from 'qrcode';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import type { AuthUser } from '../auth/auth.types';
import { ClientsService } from '../clients/clients.service';
import { open, seal } from '../common/secret-box';
import { gcOnly } from '../settings/admin.service';
import { HOUR, MIN, num } from '../settings/store';
import { inviteMs } from '../accounts/accounts.service';
import { ALL_PERMS, PERMS, portalActor, portalUser, readPerms, type Perms, type PortalCtx } from './portal.types';
import { today } from './open-state';
import { readLook } from './look';

const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const LOCK_CAP = 24 * HOUR;
// Entre le mot de passe et le code, la session ne vit que quelques minutes.
const PRE_MFA = 15 * MIN;
// Même travail pour un lien inconnu : le temps de réponse ne dit pas s'il existe.
let dummy: string | null = null;

export interface AccessPatch { enabled?: boolean; perms?: Perms; contactEmail?: string; contactPhone?: string }

// Accès du client final : un lien unique, puis un mot de passe et un code d'application, comme les comptes Telora.
@Injectable()
export class PortalAccessService {
  constructor(private prisma: PrismaService, private audit: AuditService, private clients: ClientsService) {}

  // ---------- côté client ----------
  private find(token: string) { return this.prisma.clientAccess.findUnique({ where: { tokenHash: sha(token) }, include: { client: { include: { partner: true } } } }); }

  // Un accès jamais terminé n'est utilisable que pendant le délai d'activation.
  private live(a: { enabled: boolean; totpEnabled: boolean; setupExpiresAt: Date } | null) { return !!a && a.enabled && (a.totpEnabled || a.setupExpiresAt.getTime() > Date.now()); }

  // Avant la connexion, le lien ne montre que le partenaire : ni le client, ni sa téléphonie.
  async check(token: string, cookie = '') {
    const a = await this.find(token);
    if (!a || !this.live(a)) throw new NotFoundException('Lien invalide');
    return { partner: { name: a.client.partner.name, color: a.client.partner.color }, first: !a.passwordHash, connected: (await this.session(cookie, ''))?.accessId === a.id };
  }

  // Première visite : le client choisit son mot de passe, une seule fois.
  async choose(token: string, password: string, ip: string) {
    const a = await this.find(token);
    if (!a || !this.live(a) || a.passwordHash) throw new NotFoundException('Lien invalide');
    const n = await this.prisma.clientAccess.updateMany({ where: { id: a.id, passwordHash: null, tokenHash: a.tokenHash }, data: { passwordHash: await AuthService.hashPassword(password) } });
    if (n.count !== 1) throw new NotFoundException('Lien invalide');
    await this.audit.log({ actorName: portalActor(a.client.name), action: 'Mot de passe de l’espace client choisi', clientId: a.clientId, ip, alert: 'ESPACE CLIENT' });
    return { session: await this.openSession(a), next: 'setup' as const };
  }

  async login(token: string, password: string, ip: string) {
    dummy ??= await AuthService.hashPassword(randomBytes(16).toString('hex'));
    const a = await this.find(token);
    const free = a && this.live(a) && a.passwordHash ? await this.attempt(a.id) : null;
    const ok = await verify(a?.passwordHash ?? dummy, password).catch(() => false);
    if (!a || !free || !ok) {
      if (a && free) await this.failed(a, 'Mot de passe de l’espace client refusé', ip, free.lock);
      throw new UnauthorizedException('Lien ou mot de passe incorrect');
    }
    // L'essai réussi est rendu, sans effacer les erreurs : seul le code remet le compteur à zéro.
    await this.prisma.clientAccess.updateMany({ where: { id: a.id, failedLogins: { gt: 0 } }, data: { failedLogins: { decrement: 1 }, ...(free.lock ? { lockedUntil: null } : {}) } });
    return { session: await this.openSession(a), next: a.totpEnabled ? 'code' as const : 'setup' as const };
  }

  // L'essai est compté, et le blocage posé, avant la vérification : des essais simultanés ne passent pas sous le seuil.
  // `updateManyAndReturn` donne à chaque essai son propre numéro, donc un seul d'entre eux tombe sur le seuil.
  private async attempt(id: string): Promise<{ lock: boolean } | null> {
    const [r] = await this.prisma.clientAccess.updateManyAndReturn({ where: { id, enabled: true, OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }] }, data: { failedLogins: { increment: 1 } }, select: { failedLogins: true } });
    if (!r) return null;
    const n = r.failedLogins, max = num('auth.maxFails'), lock = n % max === 0;
    // Chaque série d'erreurs double le blocage : 15 min, 30 min, 1 h… jusqu'à 24 h.
    if (lock) await this.prisma.clientAccess.update({ where: { id }, data: { lockedUntil: new Date(Date.now() + Math.min(LOCK_CAP, num('auth.lockMinutes') * MIN * 2 ** Math.min(20, n / max - 1))) } });
    return { lock };
  }
  private async failed(a: { id: string; clientId: string; client: { name: string } }, action: string, ip: string, lock: boolean) {
    if (lock) await this.prisma.clientAccessSession.deleteMany({ where: { accessId: a.id, mfaPassed: false } });
    await this.audit.log({ actorName: portalActor(a.client.name), action, clientId: a.clientId, ip, ok: false, alert: lock ? 'ESPACE CLIENT BLOQUÉ' : undefined });
  }
  // La ligne de l'accès est verrouillée et relue : un lien refait ou coupé pendant la connexion
  // ne laisse pas passer une session ouverte avec l'ancien.
  private async openSession(a: { id: string; tokenHash: string }) {
    const session = randomBytes(32).toString('base64url');
    await this.prisma.$transaction(async (tx) => {
      const n = await tx.clientAccess.updateMany({ where: { id: a.id, tokenHash: a.tokenHash, enabled: true }, data: { enabled: true } });
      if (n.count !== 1) throw new UnauthorizedException('Lien ou mot de passe incorrect');
      await tx.clientAccessSession.deleteMany({ where: { accessId: a.id, expiresAt: { lt: new Date() } } });
      await tx.clientAccessSession.create({ data: { accessId: a.id, tokenHash: sha(session), expiresAt: new Date(Date.now() + PRE_MFA) } });
    });
    return session;
  }

  async setupTotp(p: PortalCtx) {
    const secret = authenticator.generateSecret(20);
    const n = await this.prisma.clientAccess.updateMany({ where: { id: p.accessId, totpEnabled: false }, data: { totpSecretEnc: seal(secret) } });
    if (n.count !== 1) throw new ConflictException('La double authentification est déjà active.');
    return { qr: await toDataURL(authenticator.keyuri(p.client.name, p.client.partner.name, secret), { margin: 1, width: 220 }), secret };
  }

  // Le code accepté ouvre une session neuve : le cookie d'avant le code ne vaut plus rien.
  async verifyTotp(p: PortalCtx, code: string) {
    const a = await this.prisma.clientAccess.findUniqueOrThrow({ where: { id: p.accessId }, include: { client: true } });
    const refused = () => new BadRequestException('Code incorrect');
    const free = a.totpSecretEnc ? await this.attempt(a.id) : null;
    if (!a.totpSecretEnc || !free) throw refused();
    const delta = authenticator.checkDelta(code, open(a.totpSecretEnc)), step = Math.floor(Date.now() / 30_000) + (delta ?? 0);
    const ok = delta !== null && (await this.prisma.clientAccess.updateMany({ where: { id: a.id, totpSecretEnc: a.totpSecretEnc, OR: [{ totpStep: null }, { totpStep: { lt: step } }] }, data: { totpStep: step, totpEnabled: true, failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } })).count === 1;
    if (!ok) { await this.failed(a, 'Code de l’espace client refusé', p.ip, free.lock); throw refused(); }
    const session = randomBytes(32).toString('base64url');
    const n = await this.prisma.clientAccessSession.updateMany({ where: { id: p.sessionId, mfaPassed: false }, data: { tokenHash: sha(session), mfaPassed: true, expiresAt: new Date(Date.now() + num('auth.sessionHours') * HOUR) } });
    if (n.count !== 1) throw refused();
    await this.audit.log({ actorName: portalActor(a.client.name), action: a.totpEnabled ? 'Connexion à l’espace client' : 'Espace client activé, connexion', clientId: a.clientId, ip: p.ip });
    return session;
  }

  // Relu à chaque requête : une permission retirée ou un accès coupé s'applique tout de suite.
  async session(token: string, ip: string, preMfa = false): Promise<PortalCtx | null> {
    if (token.length < 40) return null;
    const s = await this.prisma.clientAccessSession.findUnique({ where: { tokenHash: sha(token) }, include: { access: { include: { client: { include: { partner: true } } } } } });
    const now = Date.now();
    if (!s || (!s.mfaPassed && !preMfa) || !this.live(s.access) || s.expiresAt.getTime() < now || now - s.lastSeenAt.getTime() > num('auth.idleMinutes') * MIN) return null;
    if (now - s.lastSeenAt.getTime() > MIN) await this.prisma.clientAccessSession.updateMany({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
    const { client: c, contactEmail, contactPhone, perms, look } = s.access;
    return { sessionId: s.id, accessId: s.accessId, client: { id: c.id, name: c.name, wazoTenantUuid: c.wazoTenantUuid, partner: { name: c.partner.name, color: c.partner.color } }, perms: readPerms(perms), contact: { email: contactEmail, phone: contactPhone }, look: readLook(look), user: portalUser(c), ip };
  }
  async logout(p: PortalCtx) { await this.prisma.clientAccessSession.deleteMany({ where: { id: p.sessionId } }); }

  // ---------- côté GC (onglet Info) ----------
  private url(token: string) { return `${(process.env.APP_ORIGIN ?? '').replace(/\/$/, '')}/espace#${token}`; }
  private newLink() { const token = randomBytes(32).toString('base64url'); return { tokenHash: sha(token), tokenEnc: seal(token), setupExpiresAt: new Date(Date.now() + inviteMs()) }; }
  private async mine(u: AuthUser, id: string) {
    gcOnly(u);
    const c = await this.clients.get(u, id), a = await this.prisma.clientAccess.findUnique({ where: { clientId: c.id } });
    if (!a) throw new NotFoundException('Pas encore d’accès pour ce client');
    return { c, a };
  }

  async view(u: AuthUser, id: string) {
    gcOnly(u);
    const c = await this.clients.get(u, id);
    const [a, closures] = await Promise.all([
      this.prisma.clientAccess.findUnique({ where: { clientId: c.id } }),
      this.prisma.plannedClosure.findMany({ where: { clientId: c.id, startedAt: null, toDay: { gte: today() } }, orderBy: { fromDay: 'asc' }, select: { id: true, label: true, fromDay: true, toDay: true } }),
    ]);
    if (!a) return { access: null, closures };
    return { access: { url: this.url(open(a.tokenEnc)), enabled: a.enabled, perms: readPerms(a.perms), contactEmail: a.contactEmail ?? '', contactPhone: a.contactPhone ?? '',
      lockedUntil: a.lockedUntil && a.lockedUntil.getTime() > Date.now() ? a.lockedUntil : null, lastLoginAt: a.lastLoginAt, ready: a.totpEnabled, setupExpiresAt: a.totpEnabled ? null : a.setupExpiresAt }, closures };
  }

  async create(u: AuthUser, id: string, ip: string) {
    gcOnly(u);
    const c = await this.clients.get(u, id);
    if (await this.prisma.clientAccess.findUnique({ where: { clientId: c.id } })) throw new ConflictException('Ce client a déjà un accès');
    await this.prisma.clientAccess.create({ data: { clientId: c.id, ...this.newLink(), perms: ALL_PERMS, createdBy: u.name } });
    await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Espace client créé', target: c.name, clientId: c.id, ip, alert: 'ESPACE CLIENT' });
    return this.view(u, id);
  }

  async save(u: AuthUser, id: string, b: AccessPatch, ip: string) {
    const { c, a } = await this.mine(u, id);
    const before = { enabled: a.enabled, perms: readPerms(a.perms), contactEmail: a.contactEmail ?? '', contactPhone: a.contactPhone ?? '' };
    const after = { enabled: b.enabled ?? before.enabled, perms: b.perms ? readPerms(b.perms) : before.perms, contactEmail: b.contactEmail?.trim() ?? before.contactEmail, contactPhone: b.contactPhone?.trim() ?? before.contactPhone };
    await this.prisma.clientAccess.update({ where: { id: a.id }, data: { enabled: after.enabled, perms: after.perms, contactEmail: after.contactEmail || null, contactPhone: after.contactPhone || null } });
    if (!after.enabled) await this.closeAll(a.id);
    const cut = before.enabled !== after.enabled;
    if (cut || PERMS.some((k) => before.perms[k] !== after.perms[k]) || before.contactEmail !== after.contactEmail || before.contactPhone !== after.contactPhone)
      await this.audit.log({ actorId: u.id, actorName: u.name, action: cut ? (after.enabled ? 'Espace client réactivé' : 'Espace client coupé') : 'Espace client modifié', target: c.name, clientId: c.id, ip, before, after });
    return this.view(u, id);
  }

  // Nouveau lien : l'accès repart de zéro (mot de passe, double authentification, sessions).
  // Sert aussi quand le client a perdu son mot de passe ou son téléphone.
  async renew(u: AuthUser, id: string, ip: string) {
    const { c, a } = await this.mine(u, id);
    await this.prisma.$transaction([
      this.prisma.clientAccess.update({ where: { id: a.id }, data: { ...this.newLink(), passwordHash: null, totpSecretEnc: null, totpEnabled: false, totpStep: null, failedLogins: 0, lockedUntil: null } }),
      this.closeAll(a.id),
    ]);
    await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Nouveau lien d’espace client', target: c.name, clientId: c.id, ip, alert: 'ESPACE CLIENT' });
    return this.view(u, id);
  }
  private closeAll(accessId: string) { return this.prisma.clientAccessSession.deleteMany({ where: { accessId } }); }

  async removeClosure(u: AuthUser, id: string, cid: string, ip: string) {
    gcOnly(u);
    const c = await this.clients.get(u, id);
    const row = await this.prisma.plannedClosure.findFirst({ where: { id: cid, clientId: c.id, startedAt: null } });
    if (!row) throw new NotFoundException('Fermeture introuvable ou déjà commencée');
    await this.prisma.plannedClosure.delete({ where: { id: row.id } });
    await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Fermeture prévue supprimée', target: `${row.label}, du ${row.fromDay} au ${row.toDay}`, clientId: c.id, ip });
    return this.view(u, id);
  }
}
