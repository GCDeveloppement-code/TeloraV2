import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService, type Poste } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import { FRAUD_RULES, NO_EXIT, checkExternal, matchPattern, pickRoute, type NumberCheck, type OutRoute, type RouteCheck } from './forward-rules';
import { canCall, inGroups, isDirect } from './rights-rules';

// Présence et renvois d'un client, en direct dans Wazo :
// - Ne pas déranger : PUT /users/{uuid}/services/dnd
// - renvois : PUT /users/{uuid}/forwards/{unconditional|busy|noanswer} ou /forwards en bloc,
//   la destination étant le numéro que Wazo compose depuis le contexte de la personne.
// Toute destination externe est vérifiée (anti-fraude) et confrontée aux sorties
// (outcalls) du client : un renvoi qui ne peut pas sortir est signalé.

export type FwdKind = 'unconditional' | 'busy' | 'noanswer';
export const KINDS: FwdKind[] = ['unconditional', 'busy', 'noanswer'];
const KL: Record<FwdKind, string> = { unconditional: 'Renvoi immédiat', busy: 'Renvoi si occupé', noanswer: 'Renvoi sans réponse' };
export interface DestIn { type: 'user' | 'group' | 'vm' | 'ext'; user?: string; group?: number; number?: string }
export interface FwdIn { enabled: boolean; destination?: DestIn; confirm?: boolean }
export interface Dest { type: 'user' | 'group' | 'vm' | 'ext'; label: string; uuid?: string; id?: number; number?: string }

type Ctx = { c: { id: string; wazoTenantUuid: string; meta: any }; t: string; user: AuthUser; ip: string };
type Me = { who: string; ext: string; ctx: string; vmId: number | null };
interface Env {
  users: any[]; me: Map<string, Me>; groups: { id: number; name: string; ext: string }[];
  byExt: Map<string, Dest>; routes: OutRoute[]; incl: Map<string, Set<string>> | null; ctxByName: Map<string, any>;
  perms: any[]; vm: { prefix: string; by: 'user' | 'box' } | null; postes: Map<string, Poste>;
}
interface Resolved { raw: string; dest: Dest; check?: NumberCheck; route?: RouteCheck; warn: string | null; risky: boolean }

const full = (u: any) => `${u?.firstname ?? ''} ${u?.lastname ?? ''}`.trim() || 'Sans nom';
const bad = (m: string) => new BadRequestException(m);

@Injectable()
export class ForwardsService {
  private log = new Logger('Renvois');
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService, private clients: ClientsService) {}

  private async ctx(user: AuthUser, id: string, ip = ''): Promise<Ctx> { const c = (await this.clients.get(user, id)) as any; return { c, t: c.wazoTenantUuid, user, ip }; }
  private items = async (path: string, t: string) => ((await this.wazo.get<{ items: any[] }>(path, t))?.items ?? []);
  private soft = <T>(p: Promise<T>, fb: T, what: string) => p.catch((e) => { this.log.warn(`${what} : ${(e as Error).message}`); return fb; });
  private async trace(x: Ctx, action: string, target: string, fn: () => Promise<unknown>, before?: unknown, after?: unknown) {
    try { await fn(); await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.c.id, ip: x.ip, before, after }); }
    catch (e) { await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.c.id, ip: x.ip, ok: false, after: { erreur: (e as Error).message } }); throw e; }
  }

  // Tout ce qu'il faut pour décrire et vérifier les renvois du client, lu en une fois.
  private async env(x: Ctx): Promise<Env> {
    const [users, lines, groups, outcalls, contexts, perms, feats, postes] = await Promise.all([
      this.items('/confd/1.1/users?recurse=false', x.t), this.items('/confd/1.1/lines?recurse=false', x.t),
      this.soft(this.items('/confd/1.1/groups?recurse=false', x.t), [], 'Groupes'), this.soft(this.items('/confd/1.1/outcalls?recurse=false', x.t), [], 'Sorties'),
      this.soft(this.items('/confd/1.1/contexts?recurse=false', x.t), [], 'Contextes'), this.soft(this.items('/confd/1.1/callpermissions?recurse=false', x.t), [], 'Droits d’appel'),
      this.soft(this.items('/confd/1.1/extensions/features', x.t), [], 'Codes de service'), this.clients.postes(x.user, x.c.id).catch(() => [] as Poste[]),
    ]);
    const me = new Map<string, Me>(); const byExt = new Map<string, Dest>();
    for (const u of users) me.set(u.uuid, { who: full(u), ext: '', ctx: '', vmId: u.voicemail?.id ?? null });
    for (const l of lines) {
      const u = l.users?.[0]; const m = u && me.get(u.uuid); const e = l.extensions?.[0];
      if (m && !m.ext && e?.exten) { m.ext = String(e.exten); m.ctx = l.context ?? e.context ?? ''; }
    }
    for (const [uuid, m] of me) if (m.ext) byExt.set(m.ext, { type: 'user', uuid, label: m.who });
    const grps = groups.map((g) => ({ id: g.id, name: g.label || g.name || `Groupe ${g.id}`, ext: String(g.extensions?.[0]?.exten ?? '') }));
    for (const g of grps) if (g.ext && !byExt.has(g.ext)) byExt.set(g.ext, { type: 'group', id: g.id, label: g.name });
    const routes: OutRoute[] = outcalls.map((o) => ({ id: o.id, name: o.label || o.name || `Sortie ${o.id}`, enabled: o.enabled !== false, trunks: (o.trunks ?? []).length,
      patterns: (o.extensions ?? []).map((e: any) => ({ exten: String(e.extension?.exten ?? e.exten ?? ''), context: String(e.extension?.context ?? e.context ?? '') })) }));
    // Contextes inclus : Wazo les donne dans `contexts` ; sans ce champ, on ne sait pas (pas de fausse alerte).
    const ctxByName = new Map<string, any>(contexts.map((c) => [c.name, c]));
    const nameOf = new Map<number, string>(contexts.map((c) => [c.id, c.name]));
    const incl = contexts.some((c) => Array.isArray(c.contexts)) ? new Map(contexts.map((c) => [c.name, new Set<string>((c.contexts ?? []).map((i: any) => i.name ?? nameOf.get(i.id)).filter(Boolean))])) : null;
    // Dépôt direct sur une messagerie : code de service Wazo (par numéro de poste, sinon par numéro de boîte).
    const f = (k: string) => feats.find((v: any) => v.feature === k && v.enabled !== false);
    const vf = f('vmuserslt') ? { e: f('vmuserslt'), by: 'user' as const } : f('vmboxslt') ? { e: f('vmboxslt'), by: 'box' as const } : null;
    const vm = vf ? { prefix: String(vf.e.exten).replace(/^_/, '').replace(/[.!]$/, '').replace(/X+$/i, ''), by: vf.by } : null;
    const P = new Map<string, Poste>(); for (const p of postes) if (p.userUuid && !P.has(p.userUuid)) P.set(p.userUuid, p);
    return { users, me, groups: grps.filter((g) => g.ext), byExt, routes, incl, ctxByName, perms, vm, postes: P };
  }

  private reach(E: Env, userCtx: string) {
    return (outCtx: string): boolean | null => {
      if (!outCtx || outCtx === userCtx) return true;
      if (!E.incl || !userCtx || !E.incl.has(userCtx)) return null;
      const seen = new Set<string>([userCtx]); const todo = [userCtx];
      while (todo.length) for (const n of E.incl.get(todo.pop()!) ?? []) { if (n === outCtx) return true; if (!seen.has(n)) { seen.add(n); todo.push(n); } }
      return false;
    };
  }
  // Un droit d'appel « bloquer » qui couvre ce numéro, pour cette personne ou cette sortie.
  private permWarn(E: Env, uuid: string, r: RouteCheck): string | null {
    if (!r.ok) return null;
    const p = E.perms.find((p) => p.enabled !== false && p.mode === 'deny' && (p.extensions ?? []).some((e: string) => matchPattern(e, r.format))
      && ((p.users ?? []).some((u: any) => u.uuid === uuid) || (p.outcalls ?? []).some((o: any) => o.id === r.routeId)));
    return p ? `Ce renvoi risque d’être bloqué par le droit d’appel « ${p.name} ».` : null;
  }
  private vmRaw = async (x: Ctx, E: Env, uuid: string) => {
    const m = E.me.get(uuid);
    if (!E.vm) throw bad('Le code de dépôt sur messagerie n’est pas actif dans Wazo.');
    if (!m?.vmId) throw bad(`${m?.who ?? 'Cette personne'} n’a pas de messagerie.`);
    if (E.vm.by === 'user') { if (!m.ext) throw bad(`${m.who} n’a pas de numéro interne.`); return `${E.vm.prefix}${m.ext}`; }
    const v = await this.wazo.get<any>(`/confd/1.1/voicemails/${m.vmId}`, x.t);
    return `${E.vm.prefix}${v.number}`;
  };

  // Décrit la destination stockée dans Wazo (une chaîne) pour l'écran.
  private describe(E: Env, raw: string): Dest | null {
    if (!raw) return null;
    const i = E.byExt.get(raw); if (i) return i;
    if (E.vm && raw.startsWith(E.vm.prefix) && raw.length > E.vm.prefix.length) return { type: 'vm', label: 'Messagerie' };
    const c = checkExternal(raw);
    return { type: 'ext', label: c.display || raw, number: c.display || raw };
  }
  // Ce qui empêchera un renvoi externe enregistré d'aboutir (format exact tel que Wazo le compose).
  private storedWarn(E: Env, uuid: string, raw: string): string | null {
    const m = E.me.get(uuid); const c = checkExternal(raw); const reach = this.reach(E, m?.ctx ?? '');
    const r = pickRoute([raw], E.routes, reach);
    if (r.ok) return this.permWarn(E, uuid, r);
    if (r.code === 'nomatch' && c.candidates.length && pickRoute(c.candidates, E.routes, reach).ok)
      return `Format ${raw} non reconnu par la sortie : réenregistre ce renvoi.`;
    return r.msg;
  }

  // Transforme une destination choisie à l'écran en numéro composé par Wazo, avec les vérifications.
  private async resolve(x: Ctx, E: Env, uuid: string, d: DestIn, confirm: boolean, strict = true): Promise<Resolved> {
    const self = E.me.get(uuid)!;
    if (d.type === 'user') {
      const m = d.user ? E.me.get(d.user) : undefined;
      if (!m) throw bad('Collègue introuvable chez ce client.');
      if (d.user === uuid) throw bad('On ne renvoie pas une personne vers elle-même.');
      if (!m.ext) throw bad(`${m.who} n’a pas de numéro interne.`);
      return { raw: m.ext, dest: { type: 'user', uuid: d.user, label: m.who }, warn: null, risky: false };
    }
    if (d.type === 'group') {
      const g = E.groups.find((v) => v.id === d.group); if (!g) throw bad('Groupe introuvable chez ce client.');
      return { raw: g.ext, dest: { type: 'group', id: g.id, label: g.name }, warn: null, risky: false };
    }
    if (d.type === 'vm') return { raw: await this.vmRaw(x, E, uuid), dest: { type: 'vm', label: 'Messagerie' }, warn: null, risky: false };
    const num = String(d.number ?? '').trim();
    const short = num.replace(/[ .\-]/g, '');
    const internal = /^\d{2,6}$/.test(short) ? E.byExt.get(short) : undefined;
    if (internal) {
      if (internal.uuid === uuid) throw bad('C’est le numéro de la personne elle-même.');
      return { raw: short, dest: internal, warn: null, risky: false };
    }
    const check = checkExternal(num);
    if (strict && check.status === 'refused') throw bad(check.msg);
    if (strict && check.status === 'confirm' && !confirm) throw bad(`${check.msg} Coche « Je valide ce numéro » pour continuer.`);
    const route = pickRoute(check.candidates, E.routes, this.reach(E, self.ctx));
    return { raw: route.format, dest: { type: 'ext', label: check.display, number: check.display }, check, route, warn: route.msg ?? this.permWarn(E, uuid, route), risky: check.status === 'confirm' };
  }

  private async boardOf(x: Ctx, E: Env) {
    const people = await Promise.all(E.users.map(async (u) => {
      const [sv, fw] = await Promise.all([this.wazo.get<any>(`/confd/1.1/users/${u.uuid}/services`, x.t).catch(() => null), this.wazo.get<any>(`/confd/1.1/users/${u.uuid}/forwards`, x.t).catch(() => null)]);
      const m = E.me.get(u.uuid)!; const dnd = !!sv?.dnd?.enabled;
      const fwd = Object.fromEntries(KINDS.map((k) => {
        const raw = String(fw?.[k]?.destination ?? ''); const on = !!fw?.[k]?.enabled && !!raw; const dest = this.describe(E, raw);
        return [k, { enabled: on, raw, dest, warn: on && dest?.type === 'ext' ? this.storedWarn(E, u.uuid, raw) : null }];
      })) as Record<FwdKind, { enabled: boolean; raw: string; dest: Dest | null; warn: string | null }>;
      const col = dnd ? 'dnd' : fwd.unconditional.enabled ? 'fwd' : fwd.busy.enabled || fwd.noanswer.enabled ? 'cond' : 'ok';
      const live = col === 'fwd' ? [fwd.unconditional] : col === 'cond' ? [fwd.busy, fwd.noanswer] : [];
      const p = E.postes.get(u.uuid);
      return { uuid: u.uuid, who: m.who, ext: m.ext, st: p?.st ?? 'none', dnd, col, fwd, hasVm: !!m.vmId && !!E.vm, warn: live.find((f) => f.enabled && f.warn)?.warn ?? null };
    }));
    people.sort((a, b) => a.who.localeCompare(b.who, 'fr'));
    const live = E.routes.filter((r) => r.enabled && r.trunks > 0);
    // Sorties actives que les contextes des postes n'incluent pas (cause typique d'un renvoi qui n'aboutit pas).
    const unreached = new Set<string>();
    for (const m of E.me.values()) if (m.ctx) for (const r of live) for (const p of r.patterns) if (this.reach(E, m.ctx)(p.context) === false) unreached.add(`${m.ctx} > ${p.context}`);
    const recent = (((x.c.meta ?? {}) as any).fwdRecent ?? []) as { n: string }[];
    return {
      people, recent: recent.slice(0, 6), rules: FRAUD_RULES, vm: !!E.vm, gc: x.user.kind === 'GC',
      colleagues: people.filter((p) => p.ext).map((p) => ({ uuid: p.uuid, who: p.who, ext: p.ext, st: p.st })), groups: E.groups,
      out: { ok: live.length > 0 && unreached.size === 0, msg: live.length === 0 ? NO_EXIT : unreached.size ? 'Renvois externes impossibles : les postes n’ont pas accès à la sortie opérateur.' : null,
        canLink: x.user.kind === 'GC' && unreached.size > 0 },
    };
  }

  async board(user: AuthUser, id: string) { const x = await this.ctx(user, id); return this.boardOf(x, await this.env(x)); }

  // Aperçu en direct pendant la saisie : rien n'est écrit.
  async preview(user: AuthUser, id: string, uuid: string, d: DestIn) {
    const x = await this.ctx(user, id); const E = await this.env(x);
    if (!E.me.has(uuid)) throw new NotFoundException();
    try {
      const r = await this.resolve(x, E, uuid, d, true, false);
      const status = r.check?.status ?? 'ok';
      return { status, msg: r.check?.msg ?? r.dest.label, display: r.dest.label, type: r.dest.type, warn: status === 'refused' ? null : r.warn, dial: status === 'refused' ? null : r.raw };
    } catch (e) { return { status: 'refused', msg: (e as Error).message, display: '', type: d.type, warn: null, dial: null }; }
  }

  private async remember(x: Ctx, r: Resolved) {
    if (r.dest.type !== 'ext' || !r.dest.number) return;
    const meta = { ...((x.c.meta ?? {}) as any) };
    meta.fwdRecent = [{ n: r.dest.number }, ...((meta.fwdRecent ?? []) as { n: string }[]).filter((v) => v.n !== r.dest.number)].slice(0, 6);
    await this.prisma.client.update({ where: { id: x.c.id }, data: { meta } as any }).catch((e: Error) => this.log.warn(`Derniers numéros non gardés : ${e.message}`));
    x.c.meta = meta;
  }
  // Destination à appliquer : celle choisie, sinon celle déjà enregistrée (revérifiée : elle a pu être posée depuis le poste).
  private async target(x: Ctx, E: Env, uuid: string, cur: any, f: FwdIn): Promise<Resolved | null> {
    if (f.destination) return this.resolve(x, E, uuid, f.destination, !!f.confirm);
    const raw = String(cur?.destination ?? '');
    if (!raw) { if (f.enabled) throw bad('Choisis une destination pour ce renvoi.'); return null; }
    const d = this.describe(E, raw)!;
    if (!f.enabled) return { raw, dest: d, warn: null, risky: false };
    if (d.type === 'ext') return this.resolve(x, E, uuid, { type: 'ext', number: raw }, !!f.confirm);
    return { raw, dest: d, warn: null, risky: false };
  }
  private who(E: Env, uuid: string) { const m = E.me.get(uuid); if (!m) throw new NotFoundException(); return m.who; }

  async setOne(user: AuthUser, id: string, uuid: string, kind: FwdKind, f: FwdIn, ip: string) {
    const x = await this.ctx(user, id, ip); const E = await this.env(x); const who = this.who(E, uuid);
    const cur = (await this.wazo.get<any>(`/confd/1.1/users/${uuid}/forwards`, x.t))?.[kind] ?? {};
    const r = await this.target(x, E, uuid, cur, f);
    const body = { enabled: f.enabled, destination: r?.raw ?? (cur.destination || null) };
    await this.trace(x, `${KL[kind]} ${f.enabled ? 'activé' : 'coupé'}`, f.enabled ? `${who} vers ${r!.dest.label}` : who,
      () => this.wazo.put(`/confd/1.1/users/${uuid}/forwards/${kind}`, body, x.t),
      { enabled: !!cur.enabled, destination: cur.destination ?? null }, { ...body, ...(r?.risky ? { numeroValideExplicitement: true } : {}), ...(r?.warn ? { avertissement: r.warn } : {}) });
    if (f.enabled && r) await this.remember(x, r);
    return this.boardOf(x, E);
  }

  // Les trois renvois (et Ne pas déranger) en une fois, depuis l'inspecteur.
  async setAll(user: AuthUser, id: string, uuid: string, b: Record<FwdKind, FwdIn> & { dnd?: boolean }, ip: string) {
    const x = await this.ctx(user, id, ip); const E = await this.env(x); const who = this.who(E, uuid);
    const [cur, sv] = await Promise.all([this.wazo.get<any>(`/confd/1.1/users/${uuid}/forwards`, x.t), this.wazo.get<any>(`/confd/1.1/users/${uuid}/services`, x.t).catch(() => null)]);
    const res = {} as Record<FwdKind, Resolved | null>; const body: any = {};
    for (const k of KINDS) {
      const c = cur?.[k] ?? {};
      res[k] = await this.target(x, E, uuid, c, b[k]);
      body[k] = { enabled: b[k].enabled, destination: res[k]?.raw ?? (c.destination || null) };
    }
    const dndNow = !!sv?.dnd?.enabled; const dnd = b.dnd ?? dndNow;
    const sum = (o: any) => Object.fromEntries(KINDS.map((k) => [k, o?.[k]?.enabled ? o[k].destination : 'non']));
    await this.trace(x, 'Renvois modifiés', who, async () => {
      await this.wazo.put(`/confd/1.1/users/${uuid}/forwards`, body, x.t);
      if (dnd !== dndNow) await this.wazo.put(`/confd/1.1/users/${uuid}/services/dnd`, { enabled: dnd }, x.t);
    }, { ...sum(cur), nePasDeranger: dndNow }, { ...sum(body), nePasDeranger: dnd, ...(KINDS.some((k) => b[k].enabled && res[k]?.risky) ? { numeroValideExplicitement: true } : {}) });
    for (const k of KINDS) if (b[k].enabled && res[k]) await this.remember(x, res[k]!);
    return this.boardOf(x, E);
  }

  // Glisser vers « Disponible » (tout retirer) ou « Ne pas déranger ».
  async setState(user: AuthUser, id: string, uuid: string, state: 'ok' | 'dnd', ip: string) {
    const x = await this.ctx(user, id, ip); const E = await this.env(x); const who = this.who(E, uuid);
    if (state === 'dnd') {
      await this.trace(x, 'Ne pas déranger activé', who, () => this.wazo.put(`/confd/1.1/users/${uuid}/services/dnd`, { enabled: true }, x.t));
      return this.boardOf(x, E);
    }
    const [cur, sv] = await Promise.all([this.wazo.get<any>(`/confd/1.1/users/${uuid}/forwards`, x.t), this.wazo.get<any>(`/confd/1.1/users/${uuid}/services`, x.t).catch(() => null)]);
    // Les destinations restent enregistrées : on pourra réactiver d'un clic.
    const body = Object.fromEntries(KINDS.map((k) => [k, { enabled: false, destination: cur?.[k]?.destination || null }]));
    await this.trace(x, 'Présence : disponible', who, async () => {
      if (sv?.dnd?.enabled) await this.wazo.put(`/confd/1.1/users/${uuid}/services/dnd`, { enabled: false }, x.t);
      await this.wazo.put(`/confd/1.1/users/${uuid}/forwards`, body, x.t);
    }, { nePasDeranger: !!sv?.dnd?.enabled, ...Object.fromEntries(KINDS.map((k) => [k, !!cur?.[k]?.enabled])) }, { nePasDeranger: false, renvois: 'tous coupés' });
    return this.boardOf(x, E);
  }

  // ===== Droits d'appel d'une personne (fiche unique) =====
  private async rightsOf(x: Ctx, uuid: string) {
    const [E, u] = await Promise.all([this.env(x), this.wazo.get<any>(`/confd/1.1/users/${uuid}`, x.t)]);
    this.who(E, uuid);
    const mine = (u?.groups ?? []) as any[];
    return {
      gc: x.user.kind === 'GC',
      can: canCall(E.perms, uuid, mine, E.routes, this.reach(E, E.me.get(uuid)!.ctx)),
      rules: E.perms.map((p) => ({ id: p.id, name: p.name, allow: p.mode === 'allow', on: p.enabled !== false, patterns: p.extensions ?? [], direct: isDirect(p, uuid),
        groups: inGroups(p, mine).map((g: any) => E.groups.find((v) => v.id === g.id)?.name ?? g.label ?? g.name ?? 'Groupe'),
        routes: (p.outcalls ?? []).map((o: any) => E.routes.find((r) => r.id === o.id)?.name ?? o.label ?? o.name ?? `Sortie ${o.id}`) })),
    };
  }
  async rights(user: AuthUser, id: string, uuid: string) { return this.rightsOf(await this.ctx(user, id), uuid); }

  // Applique une règle à la personne, ou la lui retire. Ses groupes et les sorties ne bougent pas.
  async setRight(user: AuthUser, id: string, uuid: string, permId: number, on: boolean, ip: string) {
    const x = await this.ctx(user, id, ip);
    // Listes lues avec l'en-tête du client : une personne ou une règle d'un autre client est introuvable.
    const E = await this.env(x); const who = this.who(E, uuid);
    const p = E.perms.find((v) => v.id === permId); if (!p) throw new NotFoundException();
    if (p.mode === 'allow' && user.kind !== 'GC') throw new ForbiddenException('Seules les équipes GC peuvent toucher à un droit qui autorise');
    if (isDirect(p, uuid) !== on) await this.trace(x, on ? 'Droit d’appel appliqué' : 'Droit d’appel retiré', `${p.name} : ${who}`,
      () => (on ? this.wazo.put(`/confd/1.1/users/${uuid}/callpermissions/${permId}`, {}, x.t) : this.wazo.call('DELETE', `/confd/1.1/users/${uuid}/callpermissions/${permId}`, { tenant: x.t })), { applique: !on }, { applique: on });
    return this.rightsOf(x, uuid);
  }
}
