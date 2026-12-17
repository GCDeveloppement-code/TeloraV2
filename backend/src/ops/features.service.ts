import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import { claimExten, moveExten } from '../config/wazo-ranges';
import { DIGITS, fmtNum } from '../config/wazo-config';
import type { AuthUser } from '../auth/auth.types';
import { isAllPickup } from './pickup-all';
import { checkFeature, FILT_SOURCES, FILT_STRATEGIES, idOk, KIND_LABEL, PATHS, toForm, wazoBody, type FeatureInput, type Kind } from './features.rules';

// Création, modification et suppression des fonctions de service d'un client,
// appliquées tout de suite dans Wazo (comme les autres écrans d'exploitation)
// et tracées dans le journal.

type Ctx = { c: any; t: string; user: AuthUser; ip: string };
const full = (u: any) => `${u?.firstname ?? ''} ${u?.lastname ?? ''}`.trim() || 'Sans nom';

@Injectable()
export class FeaturesService {
  constructor(private wazo: WazoService, private audit: AuditService, private clients: ClientsService, private prisma?: PrismaService) {}

  private async ctx(user: AuthUser, id: string, ip = ''): Promise<Ctx> {
    const c = (await this.clients.get(user, id)) as any;
    return { c, t: c.wazoTenantUuid, user, ip };
  }
  private items = async (path: string, t: string) => ((await this.wazo.get<{ items: any[] }>(path, t))?.items ?? []);
  private async trace<T>(x: Ctx, action: string, target: string, fn: () => Promise<T>, before?: unknown, after?: unknown): Promise<T> {
    try { const r = await fn(); await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.c.id, ip: x.ip, before, after }); return r; }
    catch (e) { await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.c.id, ip: x.ip, ok: false, after: { erreur: (e as Error).message } }); throw e; }
  }
  // Un droit qui autorise (international, surtaxés...) est réservé aux équipes GC.
  private guard(x: Ctx, kind: Kind, mode?: string) {
    if (kind === 'perm' && mode === 'allow' && x.user.kind !== 'GC') throw new ForbiddenException('Seules les équipes GC peuvent ouvrir un droit qui autorise');
  }

  // Listes proposées dans les formulaires.
  async choices(user: AuthUser, id: string) {
    const x = await this.ctx(user, id);
    const [users, groups, outcalls, moh] = await Promise.all([
      this.items('/confd/1.1/users?recurse=false', x.t), this.items('/confd/1.1/groups?recurse=false', x.t),
      this.items('/confd/1.1/outcalls?recurse=false', x.t).catch(() => []), this.items('/confd/1.1/moh?recurse=false', x.t).catch(() => []),
    ]);
    return {
      users: users.map((u) => ({ uuid: u.uuid, who: full(u), ext: u.lines?.[0]?.extensions?.[0]?.exten ?? u.ext ?? '' }))
        .sort((a, b) => a.ext.localeCompare(b.ext, 'fr', { numeric: true }) || a.who.localeCompare(b.who, 'fr')),
      groups: groups.map((g) => ({ id: g.id, uuid: g.uuid, name: g.label ?? g.name, ext: g.extensions?.[0]?.exten ?? '' })),
      outcalls: outcalls.map((o) => ({ id: o.id, name: o.label || o.name || `Sortie ${o.id}` })),
      moh: moh.map((m) => ({ name: m.name, label: m.label || m.name })),
      strategies: Object.entries(FILT_STRATEGIES).map(([k, l]) => ({ k, l })),
      sources: Object.entries(FILT_SOURCES).map(([k, l]) => ({ k, l })),
      gc: user.kind === 'GC',
    };
  }

  async get(user: AuthUser, id: string, kind: Kind, fid: string) {
    if (!idOk(kind, fid)) throw new NotFoundException();
    const x = await this.ctx(user, id);
    const cur = await this.wazo.get<any>(`${PATHS[kind]}/${fid}`, x.t);
    if (!cur) throw new NotFoundException();
    const f = toForm(kind, cur);
    if (kind === 'conf' || kind === 'perm') { f.pin = f.pin ? '••••' : ''; if (kind === 'conf') f.adminPin = f.adminPin ? '••••' : ''; }
    return f;
  }

  async create(user: AuthUser, id: string, kind: Kind, input: FeatureInput, ip: string) {
    const x = await this.ctx(user, id, ip);
    const f = checkFeature(kind, input);
    this.guard(x, kind, f.mode);
    const groups = await this.groupUuids(x, kind, f);
    return this.trace(x, `${KIND_LABEL[kind]} créé`, f.name, async () => {
      const r = await this.wazo.post<any>(PATHS[kind], wazoBody(kind, f), x.t);
      const fid = String(kind === 'sb' ? r.uuid : r.id);
      try {
        if (f.ext && (kind === 'conf' || kind === 'park')) {
          const e = await claimExten(this.wazo, x.t, x.c.wazoContext, kind === 'conf' ? 'conference_room' : null, f.ext);
          await this.wazo.put(`${PATHS[kind]}/${fid}/extensions/${e.id}`, {}, x.t);
        }
        await this.members(x, kind, fid, f, null, groups);
      } catch (e) {
        // Rien à moitié : la fiche créée est retirée si un rattachement échoue.
        await this.remove(x, kind, fid).catch(() => undefined);
        throw e;
      }
      return { ok: true, id: fid };
    }, undefined, { ...f, pin: f.pin ? 'défini' : '', adminPin: f.adminPin ? 'défini' : '' });
  }

  async update(user: AuthUser, id: string, kind: Kind, fid: string, input: FeatureInput, ip: string) {
    if (!idOk(kind, fid)) throw new NotFoundException();
    const x = await this.ctx(user, id, ip);
    const cur = await this.wazo.get<any>(`${PATHS[kind]}/${fid}`, x.t);
    if (!cur) throw new NotFoundException();
    if (kind === 'pick' && await isAllPickup(this.wazo, x.t, cur)) throw new BadRequestException('Le groupe « Tous » est géré automatiquement : crée un autre groupe pour une règle particulière');
    const before = toForm(kind, cur);
    // Codes masqués à la lecture : « •••• » veut dire « inchangé ».
    const keep = (v: string | undefined, old: string | undefined) => (v === '••••' ? old : v);
    const f = checkFeature(kind, { ...input, pin: keep(input.pin, before.pin), adminPin: keep(input.adminPin, before.adminPin) });
    this.guard(x, kind, f.mode);
    if (kind === 'perm' && before.mode === 'allow') this.guard(x, kind, 'allow');
    const groups = await this.groupUuids(x, kind, f);
    return this.trace(x, `${KIND_LABEL[kind]} modifié`, f.name, async () => {
      const body = wazoBody(kind, f);
      await this.wazo.put(`${PATHS[kind]}/${fid}`, kind === 'perm' ? body : stripLinks(body), x.t);
      if (kind === 'conf' || kind === 'park') await this.exten(x, kind, fid, cur, f.ext ?? '');
      await this.members(x, kind, fid, f, before, groups);
      return { ok: true, id: fid };
    }, { ...before, pin: undefined, adminPin: undefined }, { ...f, pin: undefined, adminPin: undefined });
  }

  async delete(user: AuthUser, id: string, kind: Kind, fid: string, ip: string) {
    if (!idOk(kind, fid)) throw new NotFoundException();
    const x = await this.ctx(user, id, ip);
    const cur = await this.wazo.get<any>(`${PATHS[kind]}/${fid}`, x.t);
    if (!cur) throw new NotFoundException();
    if (kind === 'perm' && cur.mode === 'allow') this.guard(x, kind, 'allow');
    if (kind === 'pick' && await isAllPickup(this.wazo, x.t, cur)) throw new BadRequestException('Le groupe « Tous » est géré automatiquement et ne peut pas être supprimé');
    if (kind === 'sb' && (cur.incalls ?? []).length) throw new BadRequestException('Un numéro entrant mène encore à ce standard : change sa destination d’abord');
    if (kind === 'conf' && (cur.incalls ?? []).length) throw new BadRequestException('Un numéro entrant mène encore à cette conférence : change sa destination d’abord');
    await this.trace(x, `${KIND_LABEL[kind]} supprimé`, cur.name ?? cur.label ?? fid, () => this.remove(x, kind, fid, cur), toForm(kind, cur));
    return { ok: true };
  }

  // ----- détails -----
  private async remove(x: Ctx, kind: Kind, fid: string, cur?: any) {
    const c = cur ?? (await this.wazo.get<any>(`${PATHS[kind]}/${fid}`, x.t).catch(() => null));
    for (const e of (kind === 'conf' || kind === 'park') ? c?.extensions ?? [] : []) {
      await this.wazo.call('DELETE', `${PATHS[kind]}/${fid}/extensions/${e.id}`, { tenant: x.t }).catch(() => undefined);
      await this.wazo.del(`/confd/1.1/extensions/${e.id}`, x.t).catch(() => undefined);
    }
    await this.wazo.del(`${PATHS[kind]}/${fid}`, x.t);
  }

  private async exten(x: Ctx, kind: 'conf' | 'park', fid: string, cur: any, want: string) {
    const e = cur.extensions?.[0];
    const rk = kind === 'conf' ? 'conference_room' : null;
    if (e && want && e.exten !== want) await moveExten(this.wazo, x.t, { id: e.id, context: e.context ?? x.c.wazoContext }, rk, want);
    else if (!e && want) { const n = await claimExten(this.wazo, x.t, x.c.wazoContext, rk, want); await this.wazo.put(`${PATHS[kind]}/${fid}/extensions/${n.id}`, {}, x.t); }
    else if (e && !want) {
      await this.wazo.call('DELETE', `${PATHS[kind]}/${fid}/extensions/${e.id}`, { tenant: x.t });
      await this.wazo.del(`/confd/1.1/extensions/${e.id}`, x.t);
    }
  }

  private async groupUuids(x: Ctx, kind: Kind, f: FeatureInput) {
    if (kind !== 'perm' && kind !== 'pick') return new Map<number, string>();
    const gs = await this.items('/confd/1.1/groups?recurse=false', x.t);
    const m = new Map<number, string>(gs.map((g) => [Number(g.id), String(g.uuid)]));
    for (const g of [...(f.groups ?? []), ...(f.targetGroups ?? [])]) if (!m.has(g)) throw new BadRequestException('Groupe introuvable chez ce client');
    if (f.users?.length || f.targets?.length) {
      const us = new Set((await this.items('/confd/1.1/users?recurse=false', x.t)).map((u) => u.uuid));
      for (const u of [...(f.users ?? []), ...(f.targets ?? [])]) if (!us.has(u)) throw new BadRequestException('Personne introuvable chez ce client');
    }
    return m;
  }

  private async members(x: Ctx, kind: Kind, fid: string, f: FeatureInput, before: FeatureInput | null, groups: Map<number, string>) {
    const P = PATHS[kind], t = x.t;
    const us = (l?: string[]) => ({ users: (l ?? []).map((uuid) => ({ uuid })) });
    switch (kind) {
      case 'pick':
        await this.wazo.put(`${P}/${fid}/interceptors/users`, us(f.users), t);
        await this.wazo.put(`${P}/${fid}/interceptors/groups`, { groups: (f.groups ?? []).map((id) => ({ id })) }, t);
        await this.wazo.put(`${P}/${fid}/targets/users`, us(f.targets), t);
        await this.wazo.put(`${P}/${fid}/targets/groups`, { groups: (f.targetGroups ?? []).map((id) => ({ id })) }, t);
        return;
      case 'page':
        await this.wazo.put(`${P}/${fid}/callers/users`, us(f.users), t);
        await this.wazo.put(`${P}/${fid}/members/users`, us(f.targets), t);
        return;
      case 'filt':
        await this.wazo.put(`${P}/${fid}/recipients/users`, { users: (f.targets ?? []).map((uuid) => ({ uuid, timeout: null })) }, t);
        await this.wazo.put(`${P}/${fid}/surrogates/users`, us(f.users), t);
        return;
      case 'sb':
        await this.wazo.put(`${P}/${fid}/members/users`, us(f.users), t);
        return;
      case 'perm': {
        // Rattachements un par un, en ne touchant qu'aux différences.
        const diff = async <T>(now: T[] = [], was: T[] = [], path: (v: T) => string) => {
          for (const v of now) if (!was.includes(v)) await this.wazo.put(`${path(v)}/callpermissions/${fid}`, {}, t);
          for (const v of was) if (!now.includes(v)) await this.wazo.call('DELETE', `${path(v)}/callpermissions/${fid}`, { tenant: t });
        };
        await diff(f.users, before?.users, (u) => `/confd/1.1/users/${u}`);
        await diff(f.groups, before?.groups, (g) => `/confd/1.1/groups/${groups.get(g) ?? g}`);
        await diff(f.outcalls, before?.outcalls, (o) => `/confd/1.1/outcalls/${o}`);
        return;
      }
    }
  }

  // ===== Fax : numéro entrant dont la destination est « fax vers e-mail » =====
  // Un brouillon ouvert sur les services est tenu à jour, sinon sa publication
  // retirerait un numéro qu'il ne connaît pas.
  private async patchDraft(x: Ctx, fn: (nums: any[]) => any[]) {
    const db = this.prisma as any;
    const d = db ? await db.configDraft?.findUnique({ where: { clientId: x.c.id } }) : null;
    if (!d?.data?.nums) return;
    await db.configDraft.update({ where: { clientId: x.c.id }, data: { data: { ...d.data, nums: fn(d.data.nums) } } });
  }

  async faxSave(user: AuthUser, id: string, fid: string | null, input: { num?: string; email?: string }, ip: string) {
    const x = await this.ctx(user, id, ip);
    const email = String(input.email ?? '').trim();
    if (!/^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(email) || email.length > 80) throw new BadRequestException('Adresse e-mail invalide');
    const dest = { type: 'application', application: 'fax_to_mail', email };
    if (fid) {
      if (!/^\d{1,10}$/.test(fid)) throw new NotFoundException();
      const cur = await this.wazo.get<any>(`/confd/1.1/incalls/${fid}`, x.t);
      if (!cur || cur.destination?.application !== 'fax_to_mail') throw new NotFoundException();
      await this.trace(x, 'Fax modifié', `${cur.extensions?.[0]?.exten ?? fid} vers ${email}`, () => this.wazo.put(`/confd/1.1/incalls/${fid}`, { ...stripLinks(cur), destination: dest }, x.t), { email: cur.destination?.email }, { email });
      await this.patchDraft(x, (n) => n.map((v) => (v.id === `n${fid}` ? { ...v, d: { t: 'raw', label: `Fax vers ${email}`, raw: dest } } : v)));
      return { ok: true, id: fid };
    }
    const num = DIGITS(String(input.num ?? ''));
    if (num.length < 4 || num.length > 15) throw new BadRequestException('Numéro de fax invalide');
    const incalls = await this.items('/confd/1.1/incalls', x.t);
    if (incalls.some((i) => DIGITS(i.extensions?.[0]?.exten ?? '') === num)) throw new BadRequestException('Ce numéro est déjà un numéro entrant du client');
    const ctxs = await this.items('/confd/1.1/contexts?type=incall', x.t).catch(() => []);
    const context = ctxs[0]?.name;
    if (!context) throw new BadRequestException('Contexte des appels entrants introuvable dans Wazo');
    return this.trace(x, 'Fax créé', `${fmtNum(num)} vers ${email}`, async () => {
      const r = await this.wazo.post<any>('/confd/1.1/incalls', { destination: dest, description: 'Fax' }, x.t);
      try {
        const e = await this.wazo.post<any>('/confd/1.1/extensions', { exten: num, context }, x.t);
        await this.wazo.put(`/confd/1.1/incalls/${r.id}/extensions/${e.id}`, {}, x.t);
      } catch (e) { await this.wazo.del(`/confd/1.1/incalls/${r.id}`, x.t).catch(() => undefined); throw e; }
      await this.patchDraft(x, (n) => [...n, { id: `n${r.id}`, num: fmtNum(num), type: 'Fax', d: { t: 'raw', label: `Fax vers ${email}`, raw: dest } }]);
      return { ok: true, id: String(r.id) };
    });
  }

  async faxDelete(user: AuthUser, id: string, fid: string, ip: string) {
    if (!/^\d{1,10}$/.test(fid)) throw new NotFoundException();
    const x = await this.ctx(user, id, ip);
    const cur = await this.wazo.get<any>(`/confd/1.1/incalls/${fid}`, x.t);
    if (!cur || cur.destination?.application !== 'fax_to_mail') throw new NotFoundException();
    await this.trace(x, 'Fax supprimé', cur.extensions?.[0]?.exten ?? fid, async () => {
      for (const e of cur.extensions ?? []) {
        await this.wazo.call('DELETE', `/confd/1.1/incalls/${fid}/extensions/${e.id}`, { tenant: x.t }).catch(() => undefined);
        await this.wazo.del(`/confd/1.1/extensions/${e.id}`, x.t).catch(() => undefined);
      }
      await this.wazo.del(`/confd/1.1/incalls/${fid}`, x.t);
    }, { email: cur.destination?.email });
    await this.patchDraft(x, (n) => n.filter((v) => v.id !== `n${fid}`));
    return { ok: true };
  }
}

// Champs en lecture seule de Wazo à ne pas renvoyer dans un PUT.
function stripLinks(b: any) {
  const o = { ...b };
  for (const k of ['links', 'extensions', 'incalls', 'interceptors', 'targets', 'callers', 'members', 'recipients', 'surrogates', 'user_members', 'users', 'groups', 'outcalls', 'tenant_uuid', 'id', 'uuid']) delete o[k];
  return o;
}
