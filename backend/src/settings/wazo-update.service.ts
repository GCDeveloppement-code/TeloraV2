import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../auth/auth.types';
import { parisNow } from '../devices/clock';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { gcOnly } from './admin.service';
import { newer, readReleases, type Release } from './wazo-releases';

const KEY = 'wazo.releases';
const DAY = 2, HOUR = 9; // le 2 du mois à 9 h, heure de Paris
const RETRY = 60 * 60_000;
type Saved = { at: string; releases: Release[] };

// Mois de contrôle auquel appartient un instant : il change le 2 à 9 h.
export function period(d: Date): string {
  const p = parisNow(d); const [y, m, j] = p.day.split('-').map(Number);
  const n = y * 12 + (m - 1) - (j > DAY || (j === DAY && p.hour >= HOUR) ? 0 : 1);
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
}

// Mise à jour de Wazo : Telora regarde s'il en existe une et montre ce qu'elle change.
// Il ne la lance jamais : elle coupe la téléphonie de tous les clients.
@Injectable()
export class WazoUpdateService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Mise à jour Wazo');
  private timer?: ReturnType<typeof setInterval>;
  private failed: { at: number; msg: string } | null = null;
  private running: Promise<Saved> | null = null;
  fetchReleases: () => Promise<Release[]> = () => readReleases();
  constructor(private prisma: PrismaService, private wazo: WazoService) {}

  onModuleInit() {
    this.timer = setInterval(() => this.tick().catch((e) => this.log.warn((e as Error).message)), 60_000);
    this.timer.unref?.();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private async saved() { return ((await this.prisma.setting.findUnique({ where: { key: KEY } }))?.value ?? null) as unknown as Saved | null; }

  // Une fois par mois ; un contrôle manqué (Telora arrêté, site injoignable) est rattrapé.
  async tick(now = new Date()) {
    if (this.failed && now.getTime() - this.failed.at < RETRY) return false;
    const s = await this.saved();
    if (s && period(new Date(s.at)) === period(now)) return false;
    await this.check(now); return true;
  }

  private check(now = new Date()) {
    return (this.running ??= (async () => {
      try {
        const value: Saved = { at: now.toISOString(), releases: await this.fetchReleases() };
        const data = { value: value as unknown as Prisma.InputJsonValue, updatedBy: 'Telora' };
        await this.prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, ...data }, update: data });
        this.failed = null; return value;
      } catch (e) { this.failed = { at: now.getTime(), msg: (e as Error).message }; throw e; }
    })().finally(() => { this.running = null; }));
  }

  async view(u: AuthUser) {
    gcOnly(u);
    const [s, infos] = await Promise.all([this.saved(), this.wazo.get<{ wazo_version?: string }>('/confd/1.1/infos').catch(() => null)]);
    const installed = infos?.wazo_version ?? null; const all = s?.releases ?? []; const latest = all[0]?.v ?? null;
    const known = !!installed && /^\d{2}\.\d{2}$/.test(installed);
    const todo = known ? all.filter((r) => newer(r.v, installed)) : [];
    return {
      installed, latest, checkedAt: s?.at ?? null, error: this.failed?.msg ?? null,
      state: !latest ? 'inconnu' : !known ? 'version' : todo.length ? 'retard' : 'ajour',
      // À jour, ou version installée inconnue : les notes de la dernière version restent lisibles.
      releases: todo.length ? todo : all.slice(0, 1),
      partial: todo.length > 0 && todo.length === all.length, // d'autres versions, plus anciennes, ne sont pas listées
    };
  }

  async checkNow(u: AuthUser) {
    gcOnly(u);
    await this.check().catch(() => undefined); // l'échec est rendu dans « error », les notes déjà lues restent
    return this.view(u);
  }
}
