import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { ClientsService, type Poste } from '../clients/clients.service';
import { DirectoryService, normNumber } from '../clients/directory.service';
import { ConfigService, type PublishHook } from '../config/config.service';
import { defaultHor, readConfig, remapIds, settleDraft } from '../config/wazo-config';
import type { Config, Meta } from '../config/config.types';
import { same, stable } from '../config/periods';
import { PhoneFinisher, type Todo } from './phone-finisher';
import { convertPlans, type Converted, type Device, type Keys, type SynSite } from './synapse-plan';
import { project } from './projection';
import { applyVue, entity, flatten, labels, merge, patched, PHONE, teloraChanges, type Vue, withPhonesOf } from './vue';

export interface SyncClientInput {
  name: string; city: string; mainNumber?: string | null;
  partner: { synapseId: string; name: string; color?: string };
  sites: SynSite[];
  // Version de Telora que Synapse a lue avant d'envoyer (GET) : ses changements y sont déjà repris.
  rev?: string;
  // Remplacer un brouillon préparé à la main dans Telora avant le premier envoi.
  remplacer?: boolean;
}
type Fiche = { name: string; city: string; mainNumber: string | null; partner: string };
interface Link {
  clientId: string; sites: SynSite[]; fiche: Fiche; syn: Vue; pub: Vue; wait: Vue | null; ids: Record<string, string>; keys: Record<string, { want: string; print: string | null }>;
  todo: Todo | null; manual: string[]; partial: boolean; sentAt: Date; updatedAt: Date;
}

// Synapse agit comme une équipe GC, sans compte.
export const SYNAPSE = { id: null, name: 'Synapse', kind: 'GC' } as unknown as AuthUser;
const COLORS = ['#C8323D', '#5B45C9', '#0E7F73', '#A86300', '#2F6FD6', '#B4367A', '#3E7D2B', '#7A3FC2'];
const okPlan = (p: any) => p && typeof p === 'object' && Array.isArray(p.blocs) && Array.isArray(p.liens) && p.ressources
  && ['postes', 'calendriers', 'annonces'].every((k) => Array.isArray(p.ressources[k]));
const json = (x: unknown) => (x === null ? Prisma.DbNull : (JSON.parse(JSON.stringify(x)) as Prisma.InputJsonValue));
const BLANK = (): Config => ({ grp: [], files: [], svi: [], vm: [], snd: [], nums: [], plan: { open: null, closed: null, hor: '' }, hor: [defaultHor()], users: [], uo: {}, xu: [], hid: [] });
const MAX_TRIES = 8;

// Liaison avec Synapse. Synapse envoie et relit, Telora n'appelle jamais Synapse : l'un
// peut être arrêté, déplacé ou mis à jour sans l'autre.
// - Ce qui vient de Synapse arrive dans le BROUILLON, réglage par réglage. Rien n'entre
//   en service avant « Publier ».
// - Ce qui est publié dans Telora est rendu à Synapse sous la forme de son propre plan.
// - Un réglage changé des deux côtés garde la valeur de Telora.
@Injectable()
export class SyncService implements OnModuleInit, OnModuleDestroy, PublishHook {
  private log = new Logger('Synchro');
  private timer: NodeJS.Timeout | null = null;
  private busy = new Set<string>();
  private work = new Set<string>();
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService, private dir: DirectoryService,
    private clients: ClientsService, private config: ConfigService, private phones: PhoneFinisher) {}

  onModuleInit() { this.config.onPublish(this); this.timer = setInterval(() => void this.tick(), 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  // ---------- lecture ----------
  private async link(clientId: string) { return (await this.prisma.synapseLink.findUnique({ where: { clientId } })) as unknown as Link | null; }
  private async save(clientId: string, d: Partial<Link>) {
    const data = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === 'boolean' || v instanceof Date ? v : json(v)]));
    await this.prisma.synapseLink.update({ where: { clientId }, data });
  }

  // Le client tel qu'il est en service, avec ses téléphones.
  private async live(c: any) {
    const postes: Poste[] = await this.clients.postes(SYNAPSE, c.id);
    const open = await this.prisma.closure.findFirst({ where: { clientId: c.id, endedAt: null } });
    const { cfg } = await readConfig(this.wazo, c, postes, open ? { scheduleId: open.scheduleId, added: (open.previous as any)?.added ?? [] } : null);
    const sn = new Map(((await this.wazo.get<any>('/confd/1.1/devices', c.wazoTenantUuid))?.items ?? []).map((d: any) => [d.id, d.sn ? String(d.sn) : '']));
    const devs: Record<string, Device> = {};
    for (const p of postes) if (p.userUuid && p.deviceId && p.mac && !devs[p.userUuid]) devs[p.userUuid] = { mac: p.mac, model: p.model, ...(p.borne ? { pos: p.borne.pos ?? 1 } : {}), ...(sn.get(p.deviceId) ? { sn: sn.get(p.deviceId) as string } : {}) };
    return { cfg, postes, now: flatten(cfg, devs), count: cfg.users.length + cfg.grp.length + cfg.files.length + cfg.svi.length + cfg.nums.length };
  }

  // Après une publication : ce que Wazo a rangé autrement que le brouillon (arrondis, valeurs
  // par défaut) n'est pas un changement. Tout le reste de l'écart est voulu par Telora.
  private settled(l: Link, now: Vue): Link {
    if (!l.wait) return l;
    const syn = patched(l.syn, merge(l.wait, l.syn, now).set);
    return { ...l, syn, pub: syn, wait: null };
  }

  private convert(sites: SynSite[], main: string | null, ids: Record<string, string>) {
    const conv = remapIds(convertPlans(sites, BLANK(), main), new Map(Object.entries(ids)));
    return { conv, vue: flatten(conv.draft, conv.devices) };
  }

  // Ce que Telora a publié depuis le dernier échange, écrit dans les plans de Synapse.
  private absorb(l: Link, raw: Vue, main: string | null) {
    const now = known(l, raw);
    const changes = l.partial ? [] : teloraChanges(l.pub, now, l.syn);
    const first = this.convert(l.sites, main, l.ids).conv;
    const meta = first.userSite;
    const p = changes.length ? project(l.sites, first, changes, now, meta) : { sites: l.sites, manual: [], ids: {} };
    const ids = { ...l.ids, ...p.ids };
    const syn = patched(l.syn, Object.fromEntries(changes.map((x) => [x, now[x]])));
    return { now, changes, sites: p.sites, ids, syn, manual: [...new Set([...l.manual.filter((x) => syn[x] !== undefined || /\|@$/.test(x)), ...p.manual])],
      rev: createHash('sha256').update(stable([p.sites, changes.map((x) => [x, now[x]])])).digest('hex').slice(0, 24) };
  }

  private url = (id: string) => `${(process.env.APP_ORIGIN ?? '').replace(/\/$/, '')}/clients/${id}`;

  // Ce que Synapse affiche : ce qui est passé, ce qui manque.
  private async state(c: any, l: Link | null, view: Awaited<ReturnType<SyncService['live']>>, a: ReturnType<SyncService['absorb']> | null) {
    const [draft, trunks, rps] = await Promise.all([
      this.prisma.configDraft.findUnique({ where: { clientId: c.id }, select: { updatedAt: true, updatedBy: true } }),
      this.wazo.get<any>('/confd/1.1/trunks', c.wazoTenantUuid).then((r) => (r?.items ?? []).length > 0).catch(() => null),
      this.prisma.rpsDevice.findMany({ where: { clientId: c.id } }),
    ]);
    const by = new Map(rps.map((r) => [r.mac, r]));
    const waiting = Object.entries(l?.todo?.devs ?? {});
    const hex = (m: string) => m.replace(/[^0-9a-f]/gi, '').toUpperCase();
    const seen = new Set<string>();
    const phones = view.postes.filter((p) => p.deviceId && !seen.has(p.mac) && seen.add(p.mac)).map((p) => ({ who: p.who, ext: p.ext, mac: p.mac, model: p.model, etat: p.st, rps: by.get(hex(p.mac))?.state ?? null, rpsErreur: by.get(hex(p.mac))?.lastError ?? null }));
    return {
      clientId: c.id as string, url: this.url(c.id), lie: !!l, enService: view.count > 0, incomplet: l?.partial ?? false,
      brouillon: draft ? { le: draft.updatedAt, par: draft.updatedBy } : null, trunk: trunks,
      aPreparer: waiting.filter(([, d]) => !seen.has(d.mac)).map(([, d]) => ({ mac: d.mac, model: d.model })), telephones: phones,
      finition: l?.todo ? { enCours: l.todo.ready, erreurs: l.todo.errors ?? [] } : null,
      aFaire: a?.manual.length ? labels(a.manual, a.syn, a.now) : [],
    };
  }

  private async clientOf(synapseId: string) { return this.prisma.client.findUnique({ where: { synapseId } }); }

  async read(synapseId: string) {
    const c = await this.clientOf(synapseId);
    if (!c) throw new NotFoundException('Client inconnu de Telora');
    const view = await this.live(c);
    let l = await this.link(c.id);
    if (!l) return { ...(await this.state(c, null, view, null)), rev: null, sites: null, changements: [] };
    if (l.wait) { l = this.settled(l, known(l, view.now)); await this.save(c.id, { syn: l.syn, pub: l.pub, wait: null }); }
    const a = this.absorb(l, view.now, c.mainNumber);
    return { ...(await this.state(c, l, view, a)), rev: a.rev, sites: a.sites.map(({ id, nom, plan }) => ({ id, nom, plan })), changements: labels(a.changes, l.syn, a.now) };
  }

  // Dernière activité de chaque client relié, hors Synapse : dit à Synapse lesquels relire.
  async list() {
    const links = await this.prisma.synapseLink.findMany({ select: { clientId: true } });
    const cs = await this.prisma.client.findMany({ where: { id: { in: links.map((l) => l.clientId) } }, select: { id: true, synapseId: true } });
    const at = await this.prisma.auditLog.groupBy({ by: ['clientId'], where: { clientId: { in: cs.map((c) => c.id) }, actorName: { not: SYNAPSE.name } }, _max: { at: true } });
    const by = new Map(at.map((x) => [x.clientId, x._max.at]));
    return { clients: cs.filter((c) => c.synapseId).map((c) => ({ synapseId: c.synapseId, le: by.get(c.id) ?? null })) };
  }

  // ---------- envoi ----------
  async send(synapseId: string, b: SyncClientInput, ip: string) {
    for (const s of b.sites) if (!okPlan(s.plan)) throw new BadRequestException(`Plan d’appels du site « ${s.nom} » illisible`);
    if (new Set(b.sites.map((s) => s.id)).size !== b.sites.length) throw new BadRequestException('Deux sites ont le même identifiant');
    // Deux envois du même client en même temps créeraient deux tenants.
    if (this.busy.has(synapseId)) throw new ConflictException('Un envoi est déjà en cours pour ce client');
    this.busy.add(synapseId);
    try {
      const { c, created, fiche } = await this.card(synapseId, b, ip);
      return await this.config.exclusive(c.id, () => this.plan(c, created, fiche, b, ip));
    } finally { this.busy.delete(synapseId); }
  }

  // Partenaire et fiche client. Une valeur corrigée dans Telora n'est réécrite que si
  // Synapse a changé la sienne depuis.
  private async card(synapseId: string, b: SyncClientInput, ip: string) {
    let partner = await this.prisma.partner.findUnique({ where: { synapseId: b.partner.synapseId } });
    if (!partner) {
      const byName = await this.prisma.partner.findUnique({ where: { name: b.partner.name.trim() } });
      if (byName && !byName.synapseId) { await this.dir.updatePartner(SYNAPSE, byName.id, { synapseId: b.partner.synapseId }, ip); partner = byName; }
      else if (byName) throw new ConflictException(`Le partenaire « ${byName.name} » de Telora est relié à une autre fiche Synapse`);
      else {
        const color = b.partner.color && /^#[0-9A-Fa-f]{6}$/.test(b.partner.color) ? b.partner.color : COLORS[b.partner.synapseId.length % COLORS.length];
        const r = await this.dir.createPartner(SYNAPSE, { name: b.partner.name, color, synapseId: b.partner.synapseId }, ip);
        partner = (await this.prisma.partner.findUnique({ where: { id: r.id } }))!;
      }
    }
    const fiche: Fiche = { name: b.name.trim(), city: b.city.trim(), mainNumber: normNumber(b.mainNumber), partner: partner.id };
    let c = await this.clientOf(synapseId);
    const created = !c;
    if (c) {
      const was = (await this.link(c.id))?.fiche ?? ({} as Partial<Fiche>);
      const now: Fiche = { name: c.name, city: c.city, mainNumber: c.mainNumber, partner: c.partnerId };
      const upd = Object.fromEntries((Object.keys(fiche) as (keyof Fiche)[]).filter((k) => fiche[k] !== was[k] && fiche[k] !== now[k] && fiche[k] !== null).map((k) => [k === 'partner' ? 'partnerId' : k, fiche[k]]));
      if (Object.keys(upd).length) await this.dir.updateClient(SYNAPSE, c.id, upd, ip);
      c = (await this.prisma.client.findUnique({ where: { id: c.id } }))!;
    } else {
      const r = await this.dir.createClient(SYNAPSE, { name: fiche.name, city: fiche.city, partnerId: partner.id, mainNumber: fiche.mainNumber, synapseId }, ip);
      c = (await this.prisma.client.findUnique({ where: { id: r.id } }))!;
    }
    return { c, created, fiche };
  }

  private async plan(c: any, created: boolean, fiche: Fiche, b: SyncClientInput, ip: string) {
    const view = await this.live(c);
    const row = await this.prisma.configDraft.findUnique({ where: { clientId: c.id } });
    let l = await this.link(c.id);
    // Client préparé dans Telora sans passer par Synapse : son plan n'est jamais remplacé.
    if (!l && view.count > 0) {
      await this.audit.log({ actorName: SYNAPSE.name, action: 'Synapse : fiche client mise à jour, plan d’appels non repris (client déjà en service)', clientId: c.id, ip });
      return { ...(await this.state(c, null, view, null)), cree: false, plan: false, gardes: [],
        points: ['Ce client a été mis en service directement dans Telora : sa fiche est à jour, mais son plan d’appels n’a pas été remplacé.'] };
    }
    if (!l && row && !b.remplacer) throw new ConflictException({ statusCode: 409, code: 'BROUILLON', message: `Un brouillon préparé dans Telora par ${row.updatedBy} existe déjà pour ce client` });

    const fresh = !l || (view.count === 0 && !row && !l.partial);
    let kept: string[] = [], syn: Vue, ids: Record<string, string>, pub: Vue, manual: string[], keysNow = l?.keys ?? {}, todo: Todo = l?.todo ?? { devs: {}, keys: {}, radio: {}, ready: false, tries: 0, errors: [] };
    let draft: Config | null = null;
    let next: Converted;
    const meta: Meta = { ...((c.meta as Meta) ?? {}) };
    if (fresh) {
      ids = {}; pub = view.now; manual = []; keysNow = {};
      next = this.convert(b.sites, c.mainNumber, ids).conv;
      draft = { ...next.draft, users: view.cfg.users, snd: view.cfg.snd };
      syn = flatten(next.draft, next.devices);
      todo = { devs: { ...next.devices }, keys: { ...next.keys }, radio: next.radio, ready: false, tries: 0, errors: [] };
      meta.devices = next.devices;
    } else {
      l = this.settled(l!, known(l!, view.now));
      const a = this.absorb(l, view.now, c.mainNumber);
      if (b.rev !== a.rev) throw new ConflictException({ statusCode: 409, code: 'RELIRE', message: 'Telora a changé depuis la dernière lecture' });
      ids = a.ids;
      const A = this.convert(a.sites, c.mainNumber, ids), B = this.convert(b.sites, c.mainNumber, ids);
      next = B.conv;
      // Seul ce qui change entre les deux plans de Synapse compte : ce qu'elle ne sait pas
      // représenter ne passe jamais pour une demande de retrait.
      const asked = merge(A.vue, A.vue, B.vue).set;
      for (const p of Object.keys(asked)) if (PHONE.test(p) && asked[p] === undefined && B.vue[`${entity(p)}|@`]) delete asked[p];
      const theirs = patched(a.syn, asked);
      const pubCfg = view.cfg, base = row ? settleDraft(row.data as unknown as Config, pubCfg) : pubCfg;
      const devs = { ...Object.fromEntries(Object.entries(todo.devs)) };
      const ours = withPhonesOf(row ? flatten(base, devs) : a.now, a.syn);
      const m = merge(row ? a.syn : a.now, ours, theirs);
      kept = labels(m.kept, theirs, ours);
      syn = theirs; pub = l.partial ? l.pub : a.now; manual = a.manual.filter((p) => !(p in asked));
      const conf = Object.fromEntries(Object.entries(m.set).filter(([p]) => !PHONE.test(p)));
      if (Object.keys(conf).length) draft = applyVue(base, conf);
      // Téléphones : un nouveau MAC attend « Publier », un numéro de série part tout de suite.
      const touched = new Set(Object.keys(m.set).filter((p) => PHONE.test(p)).map((p) => entity(p).slice(2)));
      for (const k of touched) if (next.devices[k]) {
        todo.devs[k] = next.devices[k];
        if (m.set[`u|${k}|dev`]) meta.devices = { ...(meta.devices ?? {}), [k]: next.devices[k] };
      }
      for (const [k, want] of Object.entries(next.keys)) if (keyPrint(want) !== keysNow[k]?.want && keyPrint(want) !== keyPrint(A.conv.keys[k])) todo.keys[k] = want;
      if (!same(A.conv.radio, B.conv.radio)) todo.radio = next.radio;
      const waits = Object.keys(m.set).some((p) => /\|(dev|dect)$/.test(p)) || Object.keys(todo.keys).length > 0 || !same(A.conv.radio, B.conv.radio);
      if (!draft && !row && waits) draft = base;
      if (!draft && !row && touched.size) todo = { ...todo, ready: true, tries: 0, errors: [] };
    }

    if (draft) await this.prisma.configDraft.upsert({ where: { clientId: c.id }, create: { clientId: c.id, data: json(draft) as Prisma.InputJsonValue, updatedBy: SYNAPSE.name }, update: { data: json(draft) as Prisma.InputJsonValue, updatedById: null, updatedBy: SYNAPSE.name, notes: Prisma.DbNull } });
    const some = Object.keys(todo.devs).length + Object.keys(todo.keys).length + Object.keys(todo.radio).length > 0;
    const data = { sites: b.sites, fiche, syn, pub, wait: null, ids, keys: keysNow, todo: some ? todo : null, manual, partial: l?.partial ?? false, sentAt: new Date() };
    const cols = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typeof v === 'boolean' || v instanceof Date ? v : json(v)])) as any;
    await this.prisma.synapseLink.upsert({ where: { clientId: c.id }, create: { clientId: c.id, ...cols }, update: cols });
    Object.assign(meta, { sites: next.sites, userSite: { ...(fresh ? {} : meta.userSite), ...next.userSite }, synapse: { at: new Date().toISOString(), warnings: next.warnings } });
    await this.prisma.client.update({ where: { id: c.id }, data: { meta: json(meta) as Prisma.InputJsonValue } });
    if (fresh || draft) {
      const counts = { utilisateurs: next.draft.xu.length, telephones: Object.keys(next.devices).length, groupes: next.draft.grp.length, files: next.draft.files.length, svi: next.draft.svi.length, messageries: next.draft.vm.length, numeros: next.draft.nums.length, horaires: next.draft.hor.length };
      await this.audit.log({ actorName: SYNAPSE.name, action: fresh ? 'Synapse : plan d’appels déposé en brouillon' : 'Synapse : changements ajoutés au brouillon', target: `${c.name}${b.sites.length > 1 ? ` (${b.sites.length} sites)` : ''}`, clientId: c.id, ip, after: { ...counts, alertes: next.warnings.length, ...(kept.length ? { gardes: kept } : {}) } });
    }
    if (todo.ready) void this.finish(c.id);
    const l2 = (await this.link(c.id))!;
    const a2 = this.absorb(l2, view.now, c.mainNumber);
    return { ...(await this.state(c, l2, view, a2)), cree: created, plan: true, points: next.warnings, gardes: kept };
  }

  // ---------- après une publication ----------
  async done(clientId: string, published: Config, ids: Map<string, string>) {
    const l = await this.link(clientId);
    if (!l) return;
    const m = { ...l.ids, ...Object.fromEntries(ids) }, r = <T>(x: T) => (x ? remapIds(x, ids) : x);
    const todo = r(l.todo);
    // Les chemins portent les identifiants entre barres, pas entre guillemets.
    await this.save(clientId, { ids: m, syn: paths(l.syn, ids), pub: paths(l.pub, ids), wait: flatten(published, todo?.devs ?? {}), keys: r(l.keys), manual: Object.keys(paths(Object.fromEntries(l.manual.map((p) => [p, 1])), ids)), partial: false,
      ...(todo ? { todo: { ...todo, ready: true, tries: 0, errors: [] } } : {}) });
    void this.finish(clientId);
  }
  async partial(clientId: string, ids: Map<string, string>) {
    const l = await this.link(clientId);
    if (!l) return;
    const r = <T>(x: T) => (x ? remapIds(x, ids) : x);
    await this.save(clientId, { ids: { ...l.ids, ...Object.fromEntries(ids) }, syn: paths(l.syn, ids), pub: paths(l.pub, ids), keys: r(l.keys), manual: Object.keys(paths(Object.fromEntries(l.manual.map((p) => [p, 1])), ids)), partial: true, ...(l.todo ? { todo: r(l.todo) } : {}) });
  }
  async pending(clientId: string) {
    const l = await this.link(clientId), t = l?.todo;
    if (!l || !t || t.ready) return [];
    const names = (k: string[]) => { const n = k.map((x) => String(l.syn[`u|${x}|who`] ?? '')).filter(Boolean); return n.length > 4 ? `${n.slice(0, 3).join(', ')} et ${n.length - 3} autres` : n.join(', '); };
    const out: string[] = [];
    if (Object.keys(t.devs).length) out.push(`Téléphones venus de Synapse : ${names(Object.keys(t.devs))}`);
    if (Object.keys(t.keys).length) out.push(`Touches venues de Synapse : ${names(Object.keys(t.keys))}`);
    return out;
  }

  // Compare ce que Wazo a gardé, puis finit téléphones et touches. Repris par la minuterie en cas d'échec.
  async finish(clientId: string): Promise<void> {
    if (this.work.has(clientId)) return;
    this.work.add(clientId);
    try {
      const c = await this.prisma.client.findUnique({ where: { id: clientId } });
      let l = await this.link(clientId);
      if (!c || !l) return;
      if (l.wait) {
        const was = l.wait, view = await this.live(c);
        l = this.settled(l, known(l, view.now));
        // Une autre publication a pu passer entre-temps : sa comparaison à elle sera faite au tour suivant.
        if (!same((await this.link(clientId))?.wait, was)) return;
        await this.save(clientId, { syn: l.syn, pub: l.pub, wait: null });
      }
      if (!l.todo?.ready) return;
      const done = await this.phones.run(SYNAPSE, c, l.todo, l.keys);
      const left = (await this.link(clientId))!;
      const tries = l.todo.tries + 1, again = done.left && tries < MAX_TRIES;
      if (done.errors.length && !again) await this.audit.log({ actorName: SYNAPSE.name, action: 'Téléphones venus de Synapse : à reprendre à la main', clientId, ok: false, after: { points: done.errors } });
      // Ce que Synapse a renvoyé pendant ce temps reste à faire.
      const fresh = left.todo && !same(left.todo, l.todo) ? left.todo : null;
      await this.save(clientId, { keys: { ...left.keys, ...done.keys }, todo: fresh ?? (done.left || done.errors.length ? { ...(done.left ?? { devs: {}, keys: {}, radio: {} }), ready: !!again, tries, errors: done.errors, next: Date.now() + Math.min(2 ** tries, 60) * 60_000 } : null) });
    } catch (e) { this.log.warn(`Suite de la publication (${clientId}) : ${(e as Error).message}`); }
    finally { this.work.delete(clientId); }
  }

  async tick() {
    const rows = (await this.prisma.synapseLink.findMany().catch(() => [])) as unknown as Link[];
    for (const l of rows) if (l.wait || (l.todo?.ready && (l.todo.next ?? 0) <= Date.now())) await this.finish(l.clientId);
  }
}

// Vue en service, sans prendre un téléphone encore à poser pour un choix de Telora.
function known(l: Link, now: Vue): Vue {
  const out = withPhonesOf(now, l.syn);
  for (const k of Object.keys(l.todo?.devs ?? {})) for (const f of ['dev', 'sn', 'dect']) { const p = `u|${k}|${f}`; if (now[`u|${k}|@`] && l.syn[p] !== undefined) out[p] = l.syn[p]; }
  return out;
}
const keyPrint = (k: Keys | undefined) => (k ? stable([k.blf, k.speed]) : '');
// Une vue suit les identifiants que Wazo vient d'attribuer, dans ses chemins et dans ses valeurs.
function paths(v: Vue, ids: Map<string, string>): Vue {
  return remapIds(Object.fromEntries(Object.entries(v).map(([p, x]) => { const [k, id, f] = p.split('|'); return [`${k}|${ids.get(id) ?? id}|${f}`, x]; })), ids);
}
