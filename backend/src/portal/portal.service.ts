import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ConfigService } from '../config/config.service';
import { checkWeek, toWeek, type Week } from '../config/week';
import { nightlyOn } from '../devices/clock';
import { TELORA_RINGS } from '../devices/ringtones';
import { SettingsService, type Apply } from '../devices/settings.service';
import { isWall, readWall, WALL_NONE, WALLS, wallFile } from '../devices/wallpapers';
import { ForwardsService } from '../ops/forwards.service';
import { OpsService } from '../ops/ops.service';
import { BadSpan, byNumber, byPerson, filterCalls, heat, hoursOf, impersonal, inHours, lineOf, series, spanName, summary, tidyNum, toCallBack, toCsv, type Call, type Line, type LogQuery, type Span } from './metrics';
import { LOOK0, cleanName, readLogo, readLook, type Look } from './look';
import { dayKey, openState, today } from './open-state';
import { PortalCallsService, TooMany } from './portal-calls.service';
import { portalUser, type Perm, type PortalCtx } from './portal.types';

const DAY = 86400_000;
const MAX_DAYS = 60, MAX_PLANNED = 20, MISSED_MAX = 100, LOG_PAGE = 50;
// Images gardées par client pour ses téléphones. Sonneries : celles qu'il peut écouter avant de choisir.
const MAX_WALLS = 8;
const RINGS = [...TELORA_RINGS.map(([id, l]) => ({ id, label: l.replace(' (Telora)', '') })), { id: 'Silent.wav', label: 'Silencieux' }];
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
  constructor(private prisma: PrismaService, private audit: AuditService, private cfg: ConfigService, private fwd: ForwardsService, private ops: OpsService, private cdr: PortalCallsService, private sets: SettingsService) {}

  onModuleInit() { this.timer = setInterval(() => this.startPlanned().catch((e) => this.log.warn(`Fermetures prévues : ${e.message}`)), 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private need(p: PortalCtx, k: Perm) { if (!p.perms[k]) throw new ForbiddenException('Cette action n’est pas ouverte dans votre espace.'); }
  private async safe<T>(p: PortalCtx, run: () => Promise<T>): Promise<T> {
    try { return await run(); } catch (e) {
      if (e instanceof Told || e instanceof ForbiddenException) throw e;
      if (e instanceof BadSpan) throw no(e.message);
      if (e instanceof TooMany) throw no('Il y a trop d’appels sur cette période. Choisissez-en une plus courte.');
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
    const me = { client: p.client.name, partner: p.client.partner, perms: p.perms, contact: p.contact, look: p.perms.look ? p.look : LOOK0 };
    const [state, closures] = await Promise.all([this.state(p).catch((e) => { this.log.warn(`${p.client.id} : ${e.message}`); return { error: DOWN }; }), p.perms.exc ? this.planned(p.client.id) : []]);
    return { ...me, state, closures };
  }
  // ---------- apparence choisie par le client ----------
  setLook(p: PortalCtx, b: Omit<Look, 'logo'>) {
    const { skin, ico, home } = b;
    return this.keepLook(p, { skin, ico, name: cleanName(b.name), home });
  }
  resetLook(p: PortalCtx) { return this.keepLook(p, LOOK0, null); }
  setLogo(p: PortalCtx, png: string | null) {
    this.need(p, 'look');
    const l = png === null ? null : readLogo(png);
    if (png !== null && !l) throw no('Cette image ne convient pas. Essayez-en une autre.');
    return this.keepLook(p, { logo: l?.key ?? null }, l?.data ?? null);
  }
  async logo(p: PortalCtx) {
    const l = p.perms.look && p.look.logo ? await this.prisma.portalLogo.findUnique({ where: { accessId: p.accessId } }) : null;
    if (!l) throw new NotFoundException();
    return Buffer.from(l.data);
  }
  // `logo` absent : l'image ne change pas. L'accès est verrouillé puis relu : un nom et un logo
  // envoyés en même temps ne s'effacent pas l'un l'autre.
  private keepLook(p: PortalCtx, change: Partial<Look>, logo?: Buffer | null) {
    this.need(p, 'look');
    return this.safe(p, async () => {
      const where = { accessId: p.accessId };
      const [before, look] = await this.prisma.$transaction(async (tx) => {
        const old = readLook((await tx.clientAccess.update({ where: { id: p.accessId }, data: { id: p.accessId } })).look), next = readLook({ ...old, ...change });
        await tx.clientAccess.update({ where: { id: p.accessId }, data: { look: { ...next } } });
        if (logo !== undefined) await tx.portalLogo.deleteMany({ where });
        if (logo) await tx.portalLogo.create({ data: { ...where, data: new Uint8Array(logo) } });
        return [old, next];
      });
      if (JSON.stringify(look) !== JSON.stringify(before)) await this.audit.log({ actorId: p.user.id, actorName: p.user.name, action: 'Apparence de l’espace client modifiée', target: p.client.name, clientId: p.client.id, ip: p.ip, before, after: look });
      return { look };
    });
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

  // ---------- heures d'ouverture : celles que suit le plan d'appel ----------
  hours(p: PortalCtx) {
    this.need(p, 'hours');
    return this.safe(p, async () => {
      const { published: c } = await this.cfg.get(p.user, p.client.id), h = c.hor.find((x) => x.id === c.plan.hor && /^h\d+$/.test(x.id));
      // more : des périodes réglées par GC (saison, demi-journée…) s'ajoutent à la semaine affichée.
      return { days: h ? toWeek(h.days) : null, hol: h?.hol ?? [], more: !!h?.wz?.length };
    });
  }
  setHours(p: PortalCtx, days: number[][][], was: number[][][]) {
    this.need(p, 'hours');
    return this.safe(p, () => this.alone(p.client.id, async () => {
      const week = checkWeek(days);
      if (typeof week === 'string') throw no(week);
      await this.cfg.setWeek(p.user, p.client.id, week, was as Week, p.ip);
      const [home, hours] = await Promise.all([this.home(p), this.hours(p)]);
      return { home, hours };
    }));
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

  // ---------- téléphones : sonnerie et fond d'écran ----------
  private async walls(clientId: string) {
    const l = await this.prisma.phoneWallpaper.findMany({ where: { clientId }, orderBy: { createdAt: 'asc' }, select: { key: true } });
    return [...new Set(l.map((x) => `perso-${x.key}`))];
  }
  private async phoneView(p: PortalCtx) {
    const [phones, own] = await Promise.all([this.sets.phones(p.user, p.client.id), this.walls(p.client.id)]);
    return { phones, rings: RINGS, walls: WALLS.map(([id, label]) => ({ id, label })), own, night: nightlyOn() };
  }
  phones(p: PortalCtx) { this.need(p, 'phone'); return this.safe(p, () => this.phoneView(p)); }

  choosePhones(p: PortalCtx, b: { phone?: string; ring?: string; wall?: string; apply: Apply }) {
    this.need(p, 'phone');
    return this.safe(p, async () => {
      if (b.ring === undefined && b.wall === undefined) throw no('Choisissez une sonnerie ou un fond d’écran.');
      if (b.ring !== undefined && !RINGS.some((r) => r.id === b.ring)) throw no('Cette sonnerie n’existe plus. Actualisez la page.');
      if (b.wall !== undefined && b.wall !== WALL_NONE && !WALLS.some(([k]) => k === b.wall) && !(await this.walls(p.client.id)).includes(b.wall)) throw no('Cette image n’existe plus. Actualisez la page.');
      const apply = nightlyOn() ? b.apply : 'now';
      const { envoyes, echecs } = await this.sets.choosePhones(p.user, p.client.id, { phone: b.phone ?? null, ring: b.ring, wall: b.wall, apply }, p.ip);
      return { ...(await this.phoneView(p)), sent: envoyes, failed: echecs };
    });
  }

  addWall(p: PortalCtx, jpg: string) {
    this.need(p, 'phone');
    return this.safe(p, async () => {
      if ((await this.walls(p.client.id)).length >= MAX_WALLS) throw no(`Vous avez déjà ${MAX_WALLS} images. Supprimez-en une d’abord.`);
      const files = await readWall(jpg);
      if (!files) throw no('Cette image ne convient pas. Essayez-en une autre.');
      const key = randomBytes(16).toString('hex'), id = `perso-${key}`;
      await this.prisma.phoneWallpaper.createMany({ data: files.map(([size, data]) => ({ name: wallFile(id, size), key, clientId: p.client.id, data: new Uint8Array(data) })) });
      return { id, own: await this.walls(p.client.id) };
    });
  }
  removeWall(p: PortalCtx, id: string) {
    this.need(p, 'phone');
    return this.safe(p, async () => {
      if (!(await this.walls(p.client.id)).includes(id)) throw new NotFoundException();
      // Un téléphone remis à zéro la redemanderait.
      if ((await this.sets.phones(p.user, p.client.id)).some((x) => x.wall === id)) throw no('Cette image est encore affichée sur un téléphone.');
      await this.prisma.phoneWallpaper.deleteMany({ where: { clientId: p.client.id, key: id.slice(6) } });
      return { own: await this.walls(p.client.id) };
    });
  }
  async wall(file: string) {
    const w = file.startsWith('perso-') && isWall(file) ? await this.prisma.phoneWallpaper.findUnique({ where: { name: file } }) : null;
    if (!w) throw new NotFoundException();
    return Buffer.from(w.data);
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

  // ---------- appels ----------
  // Numéros et salariés du client, sans ce qui désigne une personne si GC ne l'a pas ouvert.
  private book(p: PortalCtx) {
    return this.cdr.once(`${p.client.id}|config`, async () => {
      const c = (await this.cfg.get(p.user, p.client.id)).published;
      return { lines: (c.nums ?? []).map((n): Line => ({ num: n.num, type: n.type, direct: n.d?.t === 'user' })), users: (c.users ?? []).map((u) => ({ key: u.key, who: u.who, ext: u.ext })), files: new Map((c.files ?? []).map((f) => [f.id, f.name])) };
    });
  }
  private seen(p: PortalCtx, calls: Call[], lines: Line[]) { return p.perms.people ? { calls, lines } : impersonal(calls, lines); }
  private async read(p: PortalCtx, s: Span) {
    const h = hoursOf(s), [{ range, calls }, book] = await Promise.all([this.cdr.current(p.client, s), this.book(p)]);
    return { range, book, ...this.seen(p, inHours(calls, h), book.lines) };
  }

  stats(p: PortalCtx, s: Span) {
    this.need(p, 'stats');
    return this.safe(p, async () => {
      const { range, book, calls, lines } = await this.read(p, s);
      const [before, queues] = await Promise.all([this.cdr.previous(p.client, s, range), book.files.size ? this.cdr.queues(p.client, s, range).catch((e) => { this.log.warn(`${p.client.id}, files : ${e.message}`); return null; }) : []]);
      return { versus: range.versus, now: summary(calls), before: before && summary(inHours(before, hoursOf(s))), series: series(calls, range), heat: range.days > 1 ? heat(calls) : null, numbers: byNumber(calls, lines),
        // Files : null quand Wazo ne répond pas, liste vide quand le client n'en a pas.
        queues: queues && queues.filter((q) => book.files.has(`q${q.id}`)).map((q) => ({ ...q, name: book.files.get(`q${q.id}`)! })).sort((a, b) => b.received - a.received),
        people: p.perms.people ? byPerson(calls, book.users) : null };
    });
  }
  live(p: PortalCtx) {
    this.need(p, 'stats');
    return this.safe(p, async () => {
      const r: any = await this.ops.read(p.user, p.client.id, 'live');
      if (r.err) throw new Error(r.err);
      const l = (r.calls as { dir: string; ringing: boolean }[]).filter((c) => c.dir === 'Entrant' || c.dir === 'Sortant');
      return { total: l.length, ringing: l.filter((c) => c.ringing).length };
    });
  }

  calls(p: PortalCtx, s: Span, f: LogQuery, page: number) {
    this.need(p, 'log');
    return this.safe(p, async () => {
      const { calls, lines } = await this.read(p, s), l = filterCalls(calls, f), line = lineOf(lines);
      const row = (c: Call) => ({ id: c.id, at: c.at, out: c.out, kind: c.kind, num: c.num && tidyNum(c.num), name: c.name, line: line(c.did), wait: c.wait, talk: c.kind === 'ok' ? c.talk : null, who: c.who });
      return { total: l.length, pages: Math.ceil(l.length / LOG_PAGE), rows: l.slice(page * LOG_PAGE, (page + 1) * LOG_PAGE).map(row) };
    });
  }
  // Export sans limite de nombre, écrit au fil de la lecture. Le premier morceau est lu avant de
  // répondre : une panne donne alors un vrai message, pas un fichier vide.
  exportCalls(p: PortalCtx, s: Span, f: LogQuery): Promise<AsyncGenerator<string>> {
    this.need(p, 'log');
    return this.safe(p, async () => {
      const h = hoursOf(s), [range, book] = await Promise.all([this.cdr.range(p.client, s), this.book(p)]), parts = this.cdr.all(p.client, range), first = await parts.next();
      const seen = (l: Call[]) => this.seen(p, inHours(l, h), book.lines), audit = this.audit;
      return (async function* () {
        let n = 0, whole = false;
        try {
          for (let x = first, head = true; !x.done || head; head = false) {
            const { calls, lines } = seen(x.done ? [] : x.value), l = filterCalls(calls, f);
            n += l.length; yield toCsv(l, p.perms.people, lines, head);
            if (x.done) break; x = await parts.next();
          }
          whole = true;
        } finally {
          await audit.log({ actorId: p.user.id, actorName: p.user.name, action: 'Journal d’appels exporté', target: `${n} appel${n > 1 ? 's' : ''}, ${spanName(s)}${whole ? '' : ' (interrompu)'}`, clientId: p.client.id, ip: p.ip });
        }
      })();
    });
  }

  // Appels manqués ou tombés sur la messagerie ces 7 derniers jours, sans réponse depuis.
  missed(p: PortalCtx) {
    this.need(p, 'miss');
    return this.safe(p, async () => {
      const { calls, lines } = await this.read(p, { period: '7d' }), l = toCallBack(calls), line = lineOf(lines);
      return { total: l.length, calls: l.slice(0, MISSED_MAX).map(({ did, ...c }) => ({ ...c, line: line(did) })) };
    });
  }
}
