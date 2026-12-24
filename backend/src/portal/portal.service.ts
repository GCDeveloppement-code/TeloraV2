import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ConfigService } from '../config/config.service';
import { ForwardsService } from '../ops/forwards.service';
import { OpsService } from '../ops/ops.service';
import { WazoService } from '../wazo/wazo.service';
import { dayKey, openState, today } from './open-state';
import { portalUser, type Perm, type PortalCtx } from './portal.types';

const DAY = 86400_000;
const MAX_DAYS = 60, MAX_PLANNED = 20, MISSED_DAYS = 7, MISSED_MAX = 50;
// Le client ne renvoie que vers la France ou un numéro interne : l'étranger passe par GC (fraude).
const FRENCH = /^(?:0|\+33|0033)[1-9]\d{8}$/, INTERNAL = /^\d{2,6}$/;
const BUSY = 'Cette action n’est pas possible pour le moment. Actualisez la page.';
const DOWN = 'Votre téléphonie ne répond pas pour le moment. Réessayez dans quelques minutes.';

// Message écrit pour le client. Tout autre texte (Wazo, vocabulaire interne) est remplacé.
class Told extends HttpException {}
const no = (msg: string) => new Told(msg, 400);

type Row = { id: string; clientId: string; label: string; fromDay: string; toDay: string };

@Injectable()
export class PortalService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Espace client');
  private timer: NodeJS.Timeout | null = null;
  private busy = new Set<string>();
  constructor(private prisma: PrismaService, private audit: AuditService, private cfg: ConfigService, private fwd: ForwardsService, private ops: OpsService, private wazo: WazoService) {}

  onModuleInit() { this.timer = setInterval(() => this.startPlanned().catch((e) => this.log.warn(`Fermetures prévues : ${e.message}`)), 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private need(p: PortalCtx, k: Perm) { if (!p.perms[k]) throw new ForbiddenException('Cette action n’est pas ouverte dans votre espace.'); }
  private async safe<T>(p: PortalCtx, run: () => Promise<T>): Promise<T> {
    try { return await run(); } catch (e) {
      if (e instanceof Told || e instanceof ForbiddenException) throw e;
      this.log.warn(`${p.client.id} : ${(e as Error).message}`);
      if (e instanceof NotFoundException) throw new NotFoundException('Cet élément n’existe plus. Actualisez la page.');
      if (e instanceof ConflictException || e instanceof BadRequestException) throw new ConflictException(BUSY);
      throw new BadGatewayException(DOWN);
    }
  }
  // Une seule action de fermeture à la fois par client : deux clics ne ferment pas deux fois.
  private async alone<T>(clientId: string, run: () => Promise<T>): Promise<T> {
    if (this.busy.has(clientId)) throw new ConflictException(BUSY);
    this.busy.add(clientId);
    try { return await run(); } finally { this.busy.delete(clientId); }
  }

  // ---------- accueil ----------
  async home(p: PortalCtx) {
    const me = { client: p.client.name, partner: p.client.partner, perms: p.perms, contact: p.contact };
    const [state, closures] = await Promise.all([this.state(p).catch((e) => { this.log.warn(`${p.client.id} : ${e.message}`); return { error: DOWN }; }), p.perms.exc ? this.planned(p.client.id) : []]);
    return { ...me, state, closures };
  }
  private async state(p: PortalCtx) {
    const [{ published: c }, closure] = await Promise.all([this.cfg.get(p.user, p.client.id), this.active(p.client.id)]);
    const h = c.hor.find((x) => x.id === c.plan.hor);
    return h ? { ...openState(h, closure), can: p.perms.open } : null;
  }
  private active(clientId: string) { return this.prisma.closure.findFirst({ where: { clientId, endedAt: null }, orderBy: { startedAt: 'desc' } }); }

  close(p: PortalCtx) {
    this.need(p, 'open');
    return this.safe(p, () => this.alone(p.client.id, async () => { await this.cfg.close(p.user, p.client.id, 'dem', null, p.ip); return this.home(p); }));
  }
  reopen(p: PortalCtx) {
    this.need(p, 'open');
    return this.safe(p, () => this.alone(p.client.id, async () => { await this.cfg.reopen(p.user, p.client.id, p.ip); return this.home(p); }));
  }

  // ---------- fermetures prévues ----------
  private async planned(clientId: string) {
    const [rows, act] = await Promise.all([this.prisma.plannedClosure.findMany({ where: { clientId, toDay: { gte: today() } }, orderBy: { fromDay: 'asc' } }), this.active(clientId)]);
    // Une fermeture commencée puis rouverte n'est plus à l'ordre du jour.
    return rows.filter((r) => !r.startedAt || r.closureId === act?.id).map((r) => ({ id: r.id, label: r.label, from: r.fromDay, to: r.toDay, now: !!r.startedAt }));
  }

  addClosure(p: PortalCtx, b: { label: string; from: string; to: string }) {
    this.need(p, 'exc');
    return this.safe(p, () => this.alone(p.client.id, async () => {
      const label = b.label.trim(), a = Date.parse(`${b.from}T00:00:00Z`), z = Date.parse(`${b.to}T00:00:00Z`), t = today();
      if (!label) throw no('Indiquez un motif.');
      // Un 30 février serait décalé en silence par le calendrier.
      if (isNaN(a) || isNaN(z) || dayKey(new Date(a)) !== b.from || dayKey(new Date(z)) !== b.to) throw no('Cette date n’existe pas.');
      if (b.from < t) throw no('Le premier jour est déjà passé.');
      if (b.to < b.from) throw no('Le dernier jour est avant le premier.');
      if (z - a >= MAX_DAYS * DAY) throw no(`Une fermeture dure ${MAX_DAYS} jours au plus.`);
      if (a - Date.parse(`${t}T00:00:00Z`) > 366 * DAY) throw no('Une fermeture se prévoit un an à l’avance au plus.');
      const all = await this.planned(p.client.id);
      if (all.length >= MAX_PLANNED) throw no(`${MAX_PLANNED} fermetures au plus peuvent être prévues.`);
      if (all.some((x) => x.from <= b.to && x.to >= b.from)) throw no('Une fermeture est déjà prévue sur ces jours.');
      const row = await this.prisma.plannedClosure.create({ data: { clientId: p.client.id, label, fromDay: b.from, toDay: b.to, createdBy: p.user.name } });
      if (b.from === t) {
        try { await this.start(row, p.client, p.ip); } catch (e) { await this.prisma.plannedClosure.deleteMany({ where: { id: row.id } }); throw e; }
      }
      await this.audit.log({ actorId: p.user.id, actorName: p.user.name, action: 'Fermeture prévue', target: `${label}, du ${b.from} au ${b.to}`, clientId: p.client.id, ip: p.ip });
      return this.home(p);
    }));
  }

  removeClosure(p: PortalCtx, id: string) {
    this.need(p, 'exc');
    return this.safe(p, () => this.alone(p.client.id, async () => {
      const row = await this.prisma.plannedClosure.findFirst({ where: { id, clientId: p.client.id } });
      if (!row) throw new NotFoundException();
      if (row.startedAt && (await this.active(p.client.id))?.id === row.closureId) await this.cfg.reopen(p.user, p.client.id, p.ip);
      await this.prisma.plannedClosure.deleteMany({ where: { id: row.id } });
      await this.audit.log({ actorId: p.user.id, actorName: p.user.name, action: 'Fermeture prévue supprimée', target: `${row.label}, du ${row.fromDay} au ${row.toDay}`, clientId: p.client.id, ip: p.ip });
      return this.home(p);
    }));
  }

  private async start(r: Row, client: { id: string; name: string }, ip = '') {
    await this.cfg.close(portalUser(client), r.clientId, `at:${r.toDay}T23:59`, null, ip);
    await this.prisma.plannedClosure.updateMany({ where: { id: r.id }, data: { startedAt: new Date(), closureId: (await this.active(r.clientId))?.id ?? null } });
  }
  // Chaque minute : pose les fermetures dont le premier jour est arrivé. Client déjà fermé,
  // ou Wazo injoignable : on réessaie jusqu'au dernier jour.
  async startPlanned() {
    const t = today();
    const due = await this.prisma.plannedClosure.findMany({ where: { startedAt: null, fromDay: { lte: t }, toDay: { gte: t } }, include: { client: true } });
    for (const r of due) {
      if (this.busy.has(r.clientId) || await this.active(r.clientId)) continue;
      await this.alone(r.clientId, () => this.start(r, r.client)).catch((e) => this.log.warn(`Fermeture prévue ${r.id} : ${e.message}`));
    }
  }

  // ---------- renvois ----------
  private people(b: { people: any[] }) {
    return { people: b.people.filter((x) => x.ext).map((x) => {
      const f = x.fwd.unconditional, mode = x.dnd ? 'dnd' : f.enabled ? 'fwd' : 'ok';
      return { uuid: x.uuid, name: x.who, ext: x.ext, mode, to: mode === 'fwd' ? f.dest?.label ?? '' : '', number: f.dest?.type === 'ext' ? f.dest.number ?? '' : f.dest?.type === 'user' ? f.raw : '' };
    }) };
  }
  forwards(p: PortalCtx) { this.need(p, 'fwd'); return this.safe(p, async () => this.people(await this.fwd.board(p.user, p.client.id))); }

  setForward(p: PortalCtx, uuid: string, b: { mode: 'ok' | 'fwd' | 'dnd'; number?: string }) {
    this.need(p, 'fwd');
    return this.safe(p, async () => {
      const id = p.client.id, cur = (await this.fwd.board(p.user, id)).people.find((x) => x.uuid === uuid);
      if (!cur) throw new NotFoundException();
      if (b.mode === 'fwd') {
        const n = (b.number ?? '').replace(/\(0\)/, '').replace(/[ .\-]/g, '');
        if (!FRENCH.test(n) && !INTERNAL.test(n)) throw no('Indiquez un numéro français à 10 chiffres ou un numéro interne.');
        const destination = { type: 'ext' as const, number: n }, r = await this.fwd.preview(p.user, id, uuid, destination);
        // Un numéro interne doit exister : 15 ou 3949 ne sont pas des collègues.
        if (r.status !== 'ok' || r.warn || (INTERNAL.test(n) && r.type === 'ext')) throw no('Ce numéro ne peut pas recevoir les appels. Essayez-en un autre.');
        await this.fwd.setOne(p.user, id, uuid, 'unconditional', { enabled: true, destination }, p.ip);
      } else if (cur.fwd.unconditional.enabled) await this.fwd.setOne(p.user, id, uuid, 'unconditional', { enabled: false }, p.ip);
      // Les renvois sur occupation ou sans réponse, réglés par GC, ne bougent pas.
      if (cur.dnd !== (b.mode === 'dnd')) await this.ops.setDnd(p.user, id, uuid, b.mode === 'dnd', p.ip);
      return this.people(await this.fwd.board(p.user, id));
    });
  }

  // ---------- messages : boîtes partagées seulement, jamais celle d'une personne ----------
  private async boxes(p: PortalCtx) { return (await this.cfg.get(p.user, p.client.id)).published.vm.filter((v) => v.kind === 'grp' && /^v\d+$/.test(v.id)).map((v) => ({ vm: Number(v.id.slice(1)), name: v.name })); }
  private async mine(p: PortalCtx, vm: number, msg: string) {
    if (!(await this.boxes(p)).some((b) => b.vm === vm)) throw new NotFoundException();
    const m = (await this.cfg.vmMessages(p.user, p.client.id, vm)).messages.find((x: any) => x.id === msg);
    if (!m) throw new NotFoundException();
    return m as { id: string; folder: string };
  }
  messages(p: PortalCtx) {
    this.need(p, 'vm');
    return this.safe(p, async () => ({ boxes: await Promise.all((await this.boxes(p)).map(async (b) => ({ ...b, messages: (await this.cfg.vmMessages(p.user, p.client.id, b.vm)).messages.map((m: any) => ({ id: m.id, from: m.from, at: m.at, duration: m.duration })) }))) }));
  }
  recording(p: PortalCtx, vm: number, msg: string) {
    this.need(p, 'vm');
    return this.safe(p, async () => this.cfg.vmRecording(p.user, p.client.id, vm, (await this.mine(p, vm, msg)).folder, msg, p.ip));
  }
  deleteMessage(p: PortalCtx, vm: number, msg: string) {
    this.need(p, 'vm');
    return this.safe(p, async () => { await this.cfg.vmDelete(p.user, p.client.id, vm, (await this.mine(p, vm, msg)).folder, msg, p.ip); return this.messages(p); });
  }

  // ---------- appels manqués ----------
  missed(p: PortalCtx) {
    this.need(p, 'miss');
    return this.safe(p, async () => {
      const from = new Date(Date.now() - MISSED_DAYS * DAY).toISOString();
      const r = await this.wazo.get<any>(`/call-logd/1.0/cdr?recurse=false&order=start&direction=desc&call_direction=inbound&limit=1000&from=${encodeURIComponent(from)}`, p.client.wazoTenantUuid);
      return { calls: ((r?.items ?? []) as any[]).filter((c) => c.call_direction === 'inbound' && !c.answered).slice(0, MISSED_MAX).map((c) => ({ id: c.id, from: c.source_extension || 'Numéro masqué', name: c.source_name && c.source_name !== c.source_extension ? c.source_name : '', to: c.destination_name || '', at: c.start })) };
    });
  }
}
