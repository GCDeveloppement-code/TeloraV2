import { BadRequestException, ConflictException, Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { alert, plain } from '../alerts/discord';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { gcOnly } from './admin.service';
import { ask, hostState, isReady, isRunning, pending, unask, type Outcome } from './wazo-upgrade.file';
import { WazoUpdateService } from './wazo-update.service';

const KEY = 'wazo.upgrade';
const DAYS = 30, SHOW = 7 * 24 * 3600_000; // un résultat reste affiché une semaine
type Saved = { id: string; by: string; to: string; at: string; told?: 'encours' | 'fini' };
const paris = (d: string) => new Date(d).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const RESULT: Record<Outcome, string> = { ok: 'réussie', avertissement: 'faite, à vérifier', refus: 'non faite, rien n’a changé', restaure: 'annulée, ancienne version remise', grave: 'EN ÉCHEC, à regarder tout de suite' };

// Bouton « Mettre à jour » : planifie, annule et suit la mise à jour de Wazo, que l'hôte exécute.
@Injectable()
export class WazoUpgradeService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Mise à jour Wazo');
  private timer?: ReturnType<typeof setInterval>;
  private ticking = false;
  constructor(private prisma: PrismaService, private audit: AuditService, private auth: AuthService, private upd: WazoUpdateService) {}

  onModuleInit() {
    this.timer = setInterval(() => this.tick().catch((e) => this.log.warn((e as Error).message)), 20_000);
    this.timer.unref?.();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private async saved() { return ((await this.prisma.setting.findUnique({ where: { key: KEY } }))?.value ?? null) as unknown as Saved | null; }
  private async save(v: Saved) { const d = { value: { ...v }, updatedBy: v.by }; await this.prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, ...d }, update: d }); }

  async view(u: AuthUser) {
    gcOnly(u);
    const [s, req, last] = await Promise.all([hostState(), pending(), this.saved()]);
    const by = (id?: string) => (last && last.id === id ? last.by : null);
    const running = isRunning(s);
    return {
      ready: isReady(s),
      plan: req && req.id !== s?.id ? { at: req.quand, to: req.vers, by: by(req.id) } : null,
      run: running ? { from: s!.de ?? null, to: s!.vers!, step: s!.etape!, since: s!.debut!, by: by(s!.id) } : null,
      last: !running && s?.phase === 'fini' && s.fin && Date.now() - Date.parse(s.fin) < SHOW ? { from: s.de ?? null, to: s.vers!, at: s.fin, result: s.resultat!, msg: s.message ?? '', by: by(s.id) } : null,
    };
  }

  async plan(u: AuthUser, b: { at: string; to: string; code: string }, ip: string) {
    const v = await this.view(u);
    if (!v.ready) throw new ServiceUnavailableException('Le service de mise à jour du serveur ne répond pas');
    if (v.run) throw new ConflictException('Une mise à jour est en cours');
    if (v.plan) throw new ConflictException('Une mise à jour est déjà prévue : recharge la page');
    const now = Date.now(), at = Date.parse(b.at);
    if (!(at > now - 5 * 60_000 && at < now + DAYS * 24 * 3600_000)) throw new BadRequestException(`Heure attendue : à venir, dans les ${DAYS} jours`);
    const up = await this.upd.view(u);
    if (up.state !== 'retard') throw new ConflictException('Aucune mise à jour à installer');
    if (up.latest !== b.to) throw new ConflictException(`La dernière version est ${up.latest} : recharge la page`);
    await this.auth.confirmCode(u, b.code, ip, 'mise à jour de Wazo');
    const quand = new Date(Math.max(at, now)).toISOString(), id = randomUUID();
    await this.save({ id, by: u.name, to: b.to, at: quand }); // avant la demande : l'hôte peut la prendre aussitôt
    await ask({ id, vers: b.to, quand });
    await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Mise à jour de Wazo prévue', target: `Wazo ${b.to}`, ip, after: { quand: paris(quand), de: up.installed, vers: b.to } });
    void alert('infra', 'MISE À JOUR WAZO', `Prévue le ${paris(quand)} vers ${b.to}, par ${plain(u.name)}. Téléphonie coupée pendant l’opération.`);
    return this.view(u);
  }

  async cancel(u: AuthUser, ip: string) {
    const v = await this.view(u);
    if (v.run) throw new ConflictException('La mise à jour a commencé, elle ne peut plus être annulée');
    if (!v.plan) return v;
    await unask();
    await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Mise à jour de Wazo annulée', target: `Wazo ${v.plan.to}`, ip });
    void alert('infra', 'MISE À JOUR WAZO', `Annulée par ${plain(u.name)}`);
    return this.view(u);
  }

  // Annonce le début et la fin dans le salon infra, et garde le résultat dans le journal.
  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const [s, last] = await Promise.all([hostState(), this.saved()]);
      if (!s?.phase || !last || s.id !== last.id || last.told === s.phase) return;
      await this.save({ ...last, told: s.phase });
      if (s.phase === 'encours') { void alert('infra', 'MISE À JOUR WAZO', `Commencée vers ${last.to}`); return; }
      const r = s.resultat ?? 'grave', txt = `${RESULT[r]}${s.message ? `. ${s.message}` : ''}`;
      await this.audit.log({ actorName: 'Telora', action: `Mise à jour de Wazo ${RESULT[r]}`, target: `Wazo ${last.to}`, ip: '', ok: r === 'ok' || r === 'avertissement', after: { de: s.de ?? null, message: s.message ?? '' } });
      void alert('infra', r === 'grave' ? 'ALERTE INFRA' : 'MISE À JOUR WAZO', `Vers ${last.to} : ${plain(txt, 300)}`);
    } finally { this.ticking = false; }
  }
}
