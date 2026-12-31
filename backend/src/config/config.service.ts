import { BadGatewayException, BadRequestException, ConflictException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import type { Config, Dest, Meta } from './config.types';
import { emergencyExtens } from '../common/emergency';
import { callDefaults } from './call-defaults';
import { userFieldErrors } from './user-fields';
import { restoreDraft } from './restore';
import { fmtNum, fromDest, hhmm, planSteps, readConfig, remapIds, settleDraft, writeSchedule } from './wazo-config';
import { type Week, dayText, toWeek } from './week';
import { isPortalActor } from '../portal/portal.types';
import { type ClosureNow, same, withoutAdded } from './periods';

// Accès typé aux tables ajoutées par la migration 0002 (le client Prisma est
// régénéré à la construction de l'image).
type Db = PrismaService & { configDraft: any; configVersion: any; closure: any };

const UNTIL: Record<string, string> = { '1h': 'pendant 1 heure', '14': 'jusqu’à 14 h', dem: 'jusqu’à demain à l’ouverture', man: 'jusqu’à réouverture manuelle' };

// Fermé jusqu'à réouverture manuelle : tous les jours, toute la journée, sans date de fin.
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const always = (destination: any) => ({ hours_start: '00:00', hours_end: '23:59', week_days: range(7), month_days: range(31), months: range(12), destination });

// Ce qui suit une publication sans en faire partie (liaison Synapse). Une erreur ici ne
// change jamais le résultat de la publication, déjà faite dans Wazo.
export interface PublishHook {
  done(clientId: string, published: Config, ids: Map<string, string>): Promise<void>;
  partial(clientId: string, ids: Map<string, string>): Promise<void>;
  // Ce que la publication fera en plus du brouillon, en clair.
  pending(clientId: string): Promise<string[]>;
}

@Injectable()
export class ConfigService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Config');
  private timer: NodeJS.Timeout | null = null;
  private running = new Set<string>();
  private hooks: PublishHook[] = [];
  onPublish(h: PublishHook) { this.hooks.push(h); }
  private async after(run: (h: PublishHook) => Promise<void>) {
    for (const h of this.hooks) await run(h).catch((e) => this.log.error(`Suite de la publication : ${(e as Error).message}`));
  }
  // Écrire dans le brouillon depuis Synapse et publier ne se croisent jamais.
  async exclusive<T>(clientId: string, run: () => Promise<T>): Promise<T> {
    if (this.running.has(clientId)) throw new ConflictException('Une publication est en cours dans Telora pour ce client');
    this.running.add(clientId);
    try { return await run(); } finally { this.running.delete(clientId); }
  }
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService, private clients: ClientsService) {}
  private get db() { return this.prisma as Db; }

  onModuleInit() { this.timer = setInterval(() => this.reopenExpired().catch((e) => this.log.warn(`Réouverture automatique : ${e.message}`)), 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private async published(user: AuthUser, id: string) {
    const c = await this.clients.get(user, id);
    const postes = await this.clients.postes(user, id).catch(() => []);
    const open = await this.db.closure.findFirst({ where: { clientId: c.id, endedAt: null } });
    const closure: ClosureNow | null = open ? { scheduleId: open.scheduleId, added: (open.previous as any)?.added ?? [] } : null;
    return { c, closure, ...(await readConfig(this.wazo, c as any, postes, closure)) };
  }

  async get(user: AuthUser, id: string) {
    const { c, cfg } = await this.published(user, id);
    const [draft, versions, kept, closure, extra] = await Promise.all([
      this.db.configDraft.findUnique({ where: { clientId: c.id } }),
      this.db.configVersion.findMany({ where: { clientId: c.id }, orderBy: { at: 'desc' }, take: 30, select: { id: true, at: true, actorName: true, changes: true, interrupted: true } }),
      this.db.configVersion.findMany({ where: { clientId: c.id, before: { not: Prisma.DbNull } }, orderBy: { at: 'desc' }, take: 30, select: { id: true } }),
      this.db.closure.findFirst({ where: { clientId: c.id, endedAt: null }, orderBy: { startedAt: 'desc' } }),
      Promise.all(this.hooks.map((h) => h.pending(c.id).catch(() => [] as string[]))).then((l) => l.flat()),
    ]);
    return { published: cfg, draft: draft?.data ? settleDraft(draft.data as unknown as Config, cfg) : null, draftBy: draft?.updatedBy ?? null, draftAt: draft?.updatedAt ?? null, draftNotes: (draft?.notes ?? []) as string[], extra,
      // undo : l'état d'avant cette publication est connu, on peut l'annuler.
      versions: versions.map((v: any, i: number) => ({ ...v, undo: kept.some((k: any) => k.id === v.id) || (!v.interrupted && !!versions[i + 1] && !versions[i + 1].interrupted) })), defaults: callDefaults((c as any).meta?.numbering ?? null),
      closure: closure ? { at: closure.startedAt, untilLabel: closure.untilLabel, sound: closure.sound, actorName: closure.actorName, dest: ((closure.previous as any)?.dest ?? null) as Dest | null } : null };
  }

  // seen : date du brouillon que l'écran avait sous les yeux. L'écran envoie le brouillon
  // entier : sans ce contrôle, il effacerait ce que Synapse vient d'y écrire.
  // base : dernière version que l'écran connaissait, pour la même raison quand le client change ses horaires.
  async saveDraft(user: AuthUser, id: string, data: Config, seen?: string | null, base?: string) {
    const c = await this.clients.get(user, id);
    if (!data || !Array.isArray((data as any).grp) || !(data as any).plan) throw new BadRequestException('Brouillon illisible');
    if (seen !== undefined) {
      const cur = await this.db.configDraft.findUnique({ where: { clientId: c.id } });
      if (cur?.updatedBy === 'Synapse' && (!seen || new Date(cur.updatedAt).getTime() > new Date(seen).getTime())) throw new ConflictException('Synapse vient de modifier ce brouillon : il a été rechargé, refais ta dernière modification');
    }
    if (base !== undefined) {
      const last = await this.db.configVersion.findFirst({ where: { clientId: c.id }, orderBy: { at: 'desc' }, select: { id: true, actorName: true } });
      if (last && last.id !== base && isPortalActor(last.actorName)) throw new ConflictException('Le client vient de changer ses horaires : la page a été rechargée, refais ta dernière modification');
    }
    await this.db.configDraft.upsert({ where: { clientId: c.id }, create: { clientId: c.id, data, updatedById: user.id, updatedBy: user.name }, update: { data, updatedById: user.id, updatedBy: user.name } });
    return { ok: true };
  }

  async discard(user: AuthUser, id: string, ip: string) {
    const c = await this.clients.get(user, id);
    await this.db.configDraft.deleteMany({ where: { clientId: c.id } });
    await this.audit.log({ actorId: user.id, actorName: user.name, action: 'Brouillon abandonné', clientId: c.id, ip });
    return { ok: true };
  }

  // Publication : on relit Wazo, on calcule les différences avec le brouillon,
  // on les applique dans l'ordre. Chaque opération est tracée ; à la première
  // erreur on s'arrête et le brouillon garde ce qui reste à publier.
  async publish(user: AuthUser, id: string, changes: { s: string; l: string }[], ip: string) {
    const { c, cfg: P, ctx, closure } = await this.published(user, id);
    if (this.running.has(c.id)) throw new ConflictException('Une publication est déjà en cours pour ce client');
    const draft = await this.db.configDraft.findUnique({ where: { clientId: c.id } });
    if (!draft) throw new BadRequestException('Rien à publier');
    const D = settleDraft(draft.data as unknown as Config, P);
    const sos = emergencyExtens(D);
    if (sos.length) throw new BadRequestException(`Numéro interne ${sos.join(', ')} : numéro d’urgence, à changer`);
    const bad = userFieldErrors(D);
    if (bad.length) throw new BadRequestException(bad.slice(0, 3).join(' ; '));
    // La fermeture immédiate est posée sur les horaires suivis : en changer rouvrirait le client.
    if (closure && D.plan.hor !== P.plan.hor) throw new ConflictException('Client fermé exceptionnellement : rouvre-le avant de changer les horaires suivis');
    const { steps, ids, meta } = planSteps(this.wazo, P, D, ctx, (c as any).meta ?? {}, closure);
    this.running.add(c.id);
    const done: string[] = [];
    try {
      for (const s of steps) {
        try { await s.run(); done.push(s.l); }
        catch (e) {
          const msg = (e as Error).message;
          await this.audit.log({ actorId: user.id, actorName: user.name, action: `Publication interrompue : ${s.l}`, clientId: c.id, ip, ok: false, after: { erreur: msg, faites: done } });
          // Ce qui a déjà été créé garde son identifiant Wazo dans le brouillon.
          // Les utilisateurs déjà créés quittent les ajouts, et leurs téléphones (meta) suivent leur nouvel identifiant.
          if (ids.size) {
            const made = new Set(ids.values()), left = remapIds(D, ids);
            left.xu = left.xu.filter((x) => !made.has(x.key));
            await this.db.configDraft.update({ where: { clientId: c.id }, data: { data: left as unknown as Prisma.InputJsonValue } });
            await this.prisma.client.update({ where: { id: c.id }, data: { meta: remapIds((c as any).meta ?? {}, ids) as Prisma.InputJsonValue } });
          }
          if (done.length) await this.after((h) => h.partial(c.id, ids));
          if (done.length) await this.keepInterrupted(user, id, P, done);
          return { ok: false, done, failed: s.l, error: msg };
        }
      }
      const { tpl: _tpl, ...snapshot } = remapIds(D, ids);
      await this.prisma.client.update({ where: { id: c.id }, data: { meta: remapIds(meta, ids) as Prisma.InputJsonValue } });
      await this.db.configVersion.create({ data: { clientId: c.id, actorName: user.name, changes: (changes ?? []).slice(0, 200), snapshot, before: P as unknown as Prisma.InputJsonValue } });
      await this.db.configDraft.deleteMany({ where: { clientId: c.id } });
      await this.audit.log({ actorId: user.id, actorName: user.name, action: `Publication : ${changes?.length ?? steps.length} changement(s)`, clientId: c.id, ip, after: { operations: done } });
      await this.after((h) => h.done(c.id, remapIds(D, ids), ids));
      return { ok: true, done };
    } finally { this.running.delete(c.id); }
  }

  // Une publication arrêtée en route a déjà changé Wazo : elle entre dans les versions, pour pouvoir l'annuler.
  private async keepInterrupted(user: AuthUser, id: string, before: Config, done: string[]) {
    try {
      const { c, cfg } = await this.published(user, id);
      await this.db.configVersion.create({ data: { clientId: c.id, actorName: user.name, changes: done.slice(0, 200).map((l) => ({ s: '~', l })), snapshot: cfg, before, interrupted: true } });
    } catch (e) { this.log.warn(`Version de la publication interrompue non gardée : ${(e as Error).message}`); }
  }

  // Retour à une version, ou à l'état d'avant elle (undo) : remis dans le brouillon,
  // adapté à ce que Wazo contient aujourd'hui. Rien ne part avant « Publier ».
  async restore(user: AuthUser, id: string, versionId: string, undo: boolean, ip: string) {
    const { c, cfg: P } = await this.published(user, id);
    if (this.running.has(c.id)) throw new ConflictException('Une publication est en cours pour ce client');
    const v = await this.db.configVersion.findFirst({ where: { id: versionId, clientId: c.id } });
    if (!v) throw new BadRequestException('Version introuvable');
    let data = undo ? v.before : v.snapshot;
    // Publication d'avant cette fonction : l'état d'avant est celui de la version précédente.
    if (!data && !v.interrupted) data = (await this.db.configVersion.findFirst({ where: { clientId: c.id, at: { lt: v.at } }, orderBy: { at: 'desc' } }))?.snapshot;
    if (!data) throw new BadRequestException('L’état d’avant cette publication n’a pas été gardé');
    const { draft, notes } = restoreDraft(data as Config, P);
    const day = new Date(v.at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
    // Déjà dans cet état : pas de brouillon à publier.
    const nothing = same(draft, P);
    if (nothing) await this.db.configDraft.deleteMany({ where: { clientId: c.id } });
    else {
      const row = { data: draft as unknown as Prisma.InputJsonValue, notes, updatedById: user.id, updatedBy: user.name };
      await this.db.configDraft.upsert({ where: { clientId: c.id }, create: { clientId: c.id, ...row }, update: row });
    }
    await this.audit.log({ actorId: user.id, actorName: user.name, action: undo ? `Publication du ${day} annulée dans le brouillon` : `Version du ${day} remise dans le brouillon`, clientId: c.id, ip, after: notes.length ? { aReprendre: notes } : undefined });
    return { ok: true, nothing, notes };
  }

  // ---------- horaires changés par le client, sans brouillon ----------
  // `was` : la semaine que le client avait sous les yeux. Si elle a changé depuis, on n'écrase rien.
  async setWeek(user: AuthUser, id: string, week: Week, was: Week, ip: string) {
    const { c, cfg: P, ctx, closure } = await this.published(user, id);
    if (this.running.has(c.id)) throw new ConflictException('Une publication est déjà en cours pour ce client');
    const h = P.hor.find((x) => x.id === P.plan.hor);
    if (!h || !/^h\d+$/.test(h.id)) throw new BadRequestException('Pas d’horaires publiés');
    const old = toWeek(h.days);
    if (!same(old, was)) throw new ConflictException('Les horaires ont changé entre-temps');
    if (same(old, week)) return;
    this.running.add(c.id);
    try {
      const days = week.map((d) => d.map(([a, b]) => [a / 60, b / 60]));
      await writeSchedule(this.wazo, ctx.tenant, { ...h, days }, closure);
      // Une version comme une autre : le technicien la voit et peut l'annuler.
      const l = `Horaires ${h.name} : ${week.flatMap((d, i) => (same(d, old[i]) ? [] : [dayText(i, d)])).join(', ')}`;
      const snapshot = { ...P, hor: P.hor.map((x) => (x.id === h.id ? { ...x, days } : x)) };
      await this.db.configVersion.create({ data: { clientId: c.id, actorName: user.name, changes: [{ s: '~', l }], snapshot, before: P } });
      await this.audit.log({ actorId: user.id, actorName: user.name, action: 'Horaires modifiés', target: l, clientId: c.id, ip });
      // Un brouillon en cours suit, jour par jour, sauf les jours que le technicien y a changés :
      // sinon, le publier remettrait les anciens horaires.
      const draft = await this.db.configDraft.findUnique({ where: { clientId: c.id } }), D = draft?.data as Config | undefined, dh = D?.hor?.find((x) => x.id === h.id);
      if (D && dh) {
        const mine = toWeek(dh.days);
        dh.days = dh.days.map((d, i) => (same(mine[i], old[i]) ? days[i] : d));
        await this.db.configDraft.update({ where: { clientId: c.id }, data: { data: D } });
      }
    } finally { this.running.delete(c.id); }
  }

  // ---------- fermeture immédiate ----------
  async close(user: AuthUser, id: string, until: string, sound: string | null, ip: string, dest?: Dest | null) {
    const { c, cfg, ctx } = await this.published(user, id);
    const label = this.untilLabel(until);
    if (await this.db.closure.findFirst({ where: { clientId: c.id, endedAt: null } })) throw new ConflictException('Le client est déjà fermé');
    if (!/^h\d+$/.test(cfg.plan.hor)) throw new BadRequestException('Publie d’abord les horaires du plan d’appel');
    const sid = Number(cfg.plan.hor.slice(1));
    const sch = await this.wazo.get<any>(`/confd/1.1/schedules/${sid}`, ctx.tenant);
    const now = new Date(Date.now()), end = this.untilDate(until, now, cfg);
    // Destination choisie pour la fermeture, sinon celle de la branche « Fermé » du plan.
    const target = dest ? fromDest(dest, ctx, new Map()) : sch.closed_destination;
    const added = end ? this.dayPeriods(now, end, target) : [always(target)];
    const path = sound ? ctx.sndPath.get(sound) ?? null : null;
    const planNums = cfg.nums.filter((n) => n.d?.t === 'plan').map((n) => n.id.slice(1));
    const greetings: Record<string, string | null> = {};
    await this.wazo.put(`/confd/1.1/schedules/${sid}`, { ...sch, exceptional_periods: [...(sch.exceptional_periods ?? []), ...added] }, ctx.tenant);
    if (path) for (const n of planNums) { const inc = await this.wazo.get<any>(`/confd/1.1/incalls/${n}`, ctx.tenant); greetings[n] = inc.greeting_sound ?? null; await this.wazo.put(`/confd/1.1/incalls/${n}`, { ...inc, greeting_sound: path }, ctx.tenant); }
    await this.db.closure.create({ data: { clientId: c.id, until: end, untilLabel: label, sound, actorName: user.name, scheduleId: sid, previous: { periods: sch.exceptional_periods ?? [], added, greetings, dest: dest ?? null } } });
    await this.audit.log({ actorId: user.id, actorName: user.name, action: `Fermeture immédiate, ${label}`, clientId: c.id, ip });
    return { ok: true };
  }

  async reopen(user: AuthUser | null, id: string, ip = '') {
    const c = user ? await this.clients.get(user, id) : await this.prisma.client.findUniqueOrThrow({ where: { id } });
    const cl = await this.db.closure.findFirst({ where: { clientId: c.id, endedAt: null } });
    if (!cl) return { ok: true };
    const prev = cl.previous as any;
    const sch = await this.wazo.get<any>(`/confd/1.1/schedules/${cl.scheduleId}`, c.wazoTenantUuid);
    const keep = withoutAdded(sch.exceptional_periods, prev.added);
    await this.wazo.put(`/confd/1.1/schedules/${cl.scheduleId}`, { ...sch, exceptional_periods: keep }, c.wazoTenantUuid);
    for (const [n, g] of Object.entries(prev.greetings ?? {})) { const inc = await this.wazo.get<any>(`/confd/1.1/incalls/${n}`, c.wazoTenantUuid); await this.wazo.put(`/confd/1.1/incalls/${n}`, { ...inc, greeting_sound: g }, c.wazoTenantUuid); }
    await this.db.closure.update({ where: { id: cl.id }, data: { endedAt: new Date() } });
    await this.audit.log({ actorId: user?.id ?? null, actorName: user?.name ?? 'Telora', action: user ? 'Réouverture manuelle' : 'Réouverture automatique', clientId: c.id, ip });
    return { ok: true };
  }

  private async reopenExpired() {
    const due = await this.db.closure.findMany({ where: { endedAt: null, until: { lt: new Date() } } });
    for (const d of due) await this.reopen(null, d.clientId);
  }

  // Durées libres : « m:90 » (minutes, 1 min à 30 jours) ou « at:2026-12-24T18:00 » (date et heure précises, heure de Paris).
  private untilLabel(u: string) {
    if (UNTIL[u]) return UNTIL[u];
    const fr = (d: Date) => d.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' à');
    const m = /^m:(\d{1,5})$/.exec(u);
    if (m && +m[1] >= 1 && +m[1] <= 43200) { const n = +m[1], h = Math.floor(n / 60), mn = n % 60; return 'pendant ' + [h ? `${h} h` : '', mn ? `${mn} min` : ''].filter(Boolean).join(' '); }
    if (/^at:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(u)) { const d = this.parisDate(u.slice(3)); if (!isNaN(d.getTime())) return 'jusqu’au ' + fr(d); }
    throw new BadRequestException('Durée inconnue');
  }

  // Interprète une date locale « AAAA-MM-JJTHH:MM » en heure de France métropolitaine, quel que soit le fuseau du serveur.
  private parisDate(local: string) {
    const guess = new Date(local + ':00Z');
    const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(guess);
    const g = (t: string) => +(p.find((x) => x.type === t)?.value ?? 0);
    const asParis = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
    return new Date(guess.getTime() - (asParis - guess.getTime()));
  }

  private untilDate(u: string, now: Date, cfg: Config): Date | null {
    if (u === 'man') return null;
    const d = new Date(now);
    if (u.startsWith('m:')) return new Date(now.getTime() + +u.slice(2) * 60_000);
    if (u.startsWith('at:')) { const e = this.parisDate(u.slice(3)); if (e <= now) throw new BadRequestException('La date de fin est déjà passée'); if (e.getTime() - now.getTime() > 90 * 86400_000) throw new BadRequestException('Fermeture limitée à 90 jours'); return e; }
    if (u === '1h') return new Date(now.getTime() + 3600_000);
    if (u === '14') { d.setHours(14, 0, 0, 0); return d <= now ? new Date(now.getTime() + 3600_000) : d; }
    if (u === 'dem') { const h = cfg.hor.find((x) => x.id === cfg.plan.hor); d.setDate(d.getDate() + 1); const wd = (d.getDay() + 6) % 7; const first = h?.days[wd]?.[0]?.[0] ?? 9; d.setHours(Math.floor(first), Math.round((first % 1) * 60), 0, 0); return d; }
    throw new BadRequestException('Durée inconnue');
  }

  // Une période exceptionnelle par jour entre maintenant et la fin, vers la destination « Fermé ».
  private dayPeriods(from: Date, to: Date, destination: any) {
    const out: any[] = []; const d = new Date(from);
    while (d < to) {
      const end = new Date(d); end.setHours(23, 59, 0, 0);
      const stop = to < end ? to : end;
      out.push({ hours_start: hhmm(d.getHours() + d.getMinutes() / 60), hours_end: hhmm(stop.getHours() + stop.getMinutes() / 60), week_days: [1, 2, 3, 4, 5, 6, 7], month_days: [d.getDate()], months: [d.getMonth() + 1], destination });
      d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0);
    }
    return out;
  }

  // ---------- messages des boîtes vocales (personnelles et de groupe), via wazo-calld ----------
  private async vmGuard(user: AuthUser, id: string, vm: number) {
    const c = await this.clients.get(user, id);
    // Relue avec l'en-tête du client : une boîte d'un autre client donne une erreur.
    const box = await this.wazo.get<any>(`/confd/1.1/voicemails/${vm}`, c.wazoTenantUuid);
    return { c, box };
  }

  async vmMessages(user: AuthUser, id: string, vm: number) {
    const { c, box } = await this.vmGuard(user, id, vm);
    // wazo-calld : GET /voicemails/{id} (ACL calld.voicemails.{id}.read, en-tête Wazo-Tenant du client).
    // Un 404 n'est pas une boîte vide (calld renvoie des dossiers vides) : on remonte l'erreur de calld,
    // après un repli diagnostic sur la liste admin filtrée par boîte.
    const note: string | null = null;
    let r: any;
    try {
      r = await this.wazo.get<any>(`/calld/1.0/voicemails/${vm}`, c.wazoTenantUuid);
    } catch (e) {
      const msg = (e as Error).message;
      if (!/\(404 sur/.test(msg)) throw e;
      const l = await this.wazo.get<any>(`/calld/1.0/voicemails/messages?voicemail_id=${vm}&voicemail_type=global`, c.wazoTenantUuid).catch(() => null);
      const items: any[] = l?.items ?? [];
      if (!items.length) throw new BadGatewayException(`Boîte vocale introuvable côté Wazo : ${msg}`);
      this.log.warn(`calld GET /voicemails/${vm} en 404, repli sur /voicemails/messages (${items.length} message(s))`);
      r = { folders: Object.values(items.reduce((a: any, m: any) => {
        const k = String(m.folder?.id ?? m.folder_id ?? ''); (a[k] ??= { id: k, name: m.folder?.name ?? '', messages: [] }).messages.push(m); return a;
      }, {})) };
    }
    const messages = (r?.folders ?? []).flatMap((f: any) => (f.messages ?? []).map((m: any) => ({
      id: String(m.id), folder: String(f.id), folderName: f.name ?? '',
      from: [m.caller_id_name, m.caller_id_num].filter(Boolean).join(' ') || 'Numéro masqué',
      at: m.timestamp ? new Date(m.timestamp * 1000).toISOString() : null, duration: m.duration ?? 0,
    })));
    messages.sort((a: any, b: any) => String(b.at).localeCompare(String(a.at)));
    return { name: box.name, number: box.number, messages, note };
  }

  async vmRecording(user: AuthUser, id: string, vm: number, folder: string, msg: string, ip: string) {
    const { c } = await this.vmGuard(user, id, vm);
    const f = await this.wazo.download(`/calld/1.0/voicemails/${vm}/messages/${encodeURIComponent(msg)}/recording`, c.wazoTenantUuid);
    await this.audit.log({ actorId: user.id, actorName: user.name, action: 'Message de boîte vocale écouté', target: String(vm), clientId: c.id, ip });
    return f;
  }

  async vmDelete(user: AuthUser, id: string, vm: number, folder: string, msg: string, ip: string) {
    const { c } = await this.vmGuard(user, id, vm);
    await this.wazo.call('DELETE', `/calld/1.0/voicemails/${vm}/messages/${encodeURIComponent(msg)}`, { tenant: c.wazoTenantUuid });
    await this.audit.log({ actorId: user.id, actorName: user.name, action: 'Message de boîte vocale supprimé', target: String(vm), clientId: c.id, ip });
    return { ok: true };
  }
}
export { fmtNum, fromDest };
