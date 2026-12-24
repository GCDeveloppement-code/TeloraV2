import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { statfs } from 'node:fs/promises';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { hostState, isRunning } from '../settings/wazo-upgrade.file';
import { alert, plain, webhook } from './discord';

const EVERY = 60_000, FAILS = 3; // une coupure d'une minute (redémarrage) ne réveille personne
const DISK_LOW = 15, DISK_OK = 18; // % libre ; l'écart évite de répéter l'alerte autour du seuil
type Watch = { k: string; down: string; up: string; run: () => Promise<unknown> };
type St = { fails: number; since: number; told: boolean };

// Surveille Wazo, la base et le disque, et prévient le salon infra à la panne puis au retour.
// Telora arrêté ne peut pas prévenir lui-même : voir docs/alertes-discord.md.
@Injectable()
export class InfraService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Infra');
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private st = new Map<string, St>();
  private diskTold = false;
  constructor(private prisma: PrismaService, private wazo: WazoService) {}

  onModuleInit() { this.timer = setInterval(() => void this.tick(), EVERY); this.timer.unref?.(); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private watches: Watch[] = [
    { k: 'wazo', down: 'Wazo ne répond plus', up: 'Wazo répond de nouveau', run: () => this.wazo.get('/confd/1.1/infos') },
    { k: 'db', down: 'La base de données ne répond plus', up: 'La base de données répond de nouveau', run: () => this.prisma.$queryRaw`SELECT 1` },
  ];
  // Le conteneur voit l'espace libre du disque du serveur (là où Docker range ses données).
  protected diskFree = async () => { const s = await statfs('/'); return (s.bavail / s.blocks) * 100; };

  async tick(now = Date.now()) {
    if (this.running || !webhook('infra')) return;
    this.running = true;
    try {
      // Coupure voulue : la mise à jour de Wazo a ses propres annonces.
      const paused = isRunning(await hostState(), now); if (paused) this.st.delete('wazo');
      await Promise.all([...this.watches.filter((w) => !paused || w.k !== 'wazo').map((w) => this.check(w, now)), this.disk()]);
    }
    catch (e) { this.log.warn((e as Error).message); }
    finally { this.running = false; }
  }

  private async check(w: Watch, now: number) {
    const s = this.st.get(w.k) ?? { fails: 0, since: now, told: false }; this.st.set(w.k, s);
    let t: ReturnType<typeof setTimeout> | undefined;
    const err = await Promise.race([w.run().then(() => null), new Promise<never>((_, no) => { t = setTimeout(() => no(new Error('délai dépassé')), 20_000); })])
      .catch((e: Error) => (w.k === 'db' ? 'connexion impossible' : e.message)).finally(() => clearTimeout(t));
    if (err === null) {
      if (s.told) await alert('infra', 'INFRA RÉTABLIE', `${w.up} (coupure de ${Math.max(1, Math.round((now - s.since) / 60_000))} min)`);
      this.st.delete(w.k); return;
    }
    if (!s.fails) s.since = now;
    s.fails++;
    if (s.fails >= FAILS && !s.told) s.told = await alert('infra', 'ALERTE INFRA', `${w.down} : ${plain(err, 200)}`); // non reçue : on réessaie à la minute suivante
  }

  private async disk() {
    const free = await this.diskFree().catch(() => null); if (free === null) return;
    if (free < DISK_LOW && !this.diskTold) this.diskTold = await alert('infra', 'ALERTE INFRA', `Disque du serveur presque plein : ${Math.floor(free)} % libre`);
    else if (free >= DISK_OK && this.diskTold) { this.diskTold = false; await alert('infra', 'INFRA RÉTABLIE', `Disque du serveur : ${Math.floor(free)} % libre`); }
  }
}
