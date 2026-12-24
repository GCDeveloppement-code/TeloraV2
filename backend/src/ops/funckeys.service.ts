import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService, type Poste } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import { cfgId } from '../devices/devices.service';
import { buildDestination, cleanDestination, cleanLabel, describe, destKey, EXTEN, type FkInput, type FkRefs, LABEL_MAX, MAX_POS, nativeKey, nativeLines, phoneInfo, supportsBlf, TYPE_FR } from './funckeys.catalog';

// Touches programmables d'un poste (CRUD complet et réorganisation) au-dessus
// de wazo-confd : GET /users/{uuid}/funckeys, PUT et DELETE /users/{uuid}/funckeys/{position},
// PUT /users/{uuid}/funckeys pour réordonner d'un coup (Wazo refuse deux touches
// identiques sur un poste, un déplacement touche par touche échouerait).
// Chaque écriture agit tout de suite et est tracée dans le journal des actions.

type Ctx = { c: { id: string; wazoTenantUuid: string }; t: string; user: AuthUser; ip: string };
type Raw = { blf?: boolean; label?: string | null; inherited?: boolean; destination?: any };
const full = (u: any) => `${u?.firstname ?? ''} ${u?.lastname ?? ''}`.trim() || 'Sans nom';
const bad = (m: string) => new BadRequestException(m);
// Une personne peut avoir un téléphone fixe et un combiné : les touches sont celles du fixe.
const posteOf = (l: Poste[], uuid: string) => { const mine = l.filter((q) => q.userUuid === uuid); return mine.find((q) => q.deviceId && !phoneInfo(q.model).dect) ?? mine[0]; };

@Injectable()
export class FunckeysService {
  private log = new Logger('Touches');
  constructor(private wazo: WazoService, private audit: AuditService, private clients: ClientsService) {}

  private async ctx(user: AuthUser, id: string, ip = ''): Promise<Ctx> {
    const c = (await this.clients.get(user, id)) as any;
    return { c, t: c.wazoTenantUuid, user, ip };
  }
  private items = async (path: string, t: string) => ((await this.wazo.get<{ items: any[] }>(path, t))?.items ?? []);
  // Une liste de choix qui manque (pas d'agents sur ce Wazo, par exemple) ne bloque pas l'écran.
  private opt = (path: string, t: string) => this.items(path, t).catch((e) => { this.log.warn(`${path} : ${(e as Error).message}`); return [] as any[]; });
  private async trace(x: Ctx, action: string, target: string, fn: () => Promise<unknown>, before?: unknown, after?: unknown) {
    try { await fn(); await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.c.id, ip: x.ip, before, after }); }
    catch (e) { await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.c.id, ip: x.ip, ok: false, before, after: { erreur: (e as Error).message } }); throw e; }
  }
  // Un combiné sans fil n'a pas de touches programmables : on ne touche à rien, les collègues vont dans l'annuaire.
  private async noDect(x: Ctx, uuid: string) {
    const p = posteOf(await this.clients.postes(x.user, x.c.id).catch(() => [] as Poste[]), uuid);
    if (p && !p.deviceId) throw bad('Aucun téléphone associé à ce poste : associe d’abord un téléphone');
    if (phoneInfo(p?.model).dect) throw bad('Un combiné sans fil n’a pas de touches de supervision : ajoute les collègues à l’annuaire du combiné');
  }

  // Types de touches natifs : écrit les lignes linekey.N du poste (Yealink) dans sa configuration
  // wazo-provd (X_telora_linekeys), puis le resynchronise pour qu'il recharge tout de suite.
  // Retourne l'état de l'envoi pour l'écran : 'envoye', 'inchange', 'sans-objet' ou 'echec'.
  private async pushNative(x: Ctx, uuid: string): Promise<{ etat: string; detail?: string }> {
    try {
      const [users, postes] = await Promise.all([this.items('/confd/1.1/users?recurse=false', x.t), this.clients.postes(x.user, x.c.id).catch(() => [] as Poste[])]);
      const me = users.find((u) => u.uuid === uuid); const p = posteOf(postes, uuid);
      if (!me || !p?.deviceId) return { etat: 'sans-objet', detail: 'Aucun poste physique' };
      const info = phoneInfo(p.model);
      if (!info.native) return { etat: 'sans-objet' };
      const P = new Map<string, Poste>(); for (const q of postes) if (q.userUuid && !P.has(q.userUuid)) P.set(q.userUuid, q);
      const [cur, refs] = await Promise.all([this.current(x, uuid), this.refs(x, users, me, P)]);
    const keys = [...cur.entries()].filter(([, k]) => !k.inherited).map(([pos, k]) => ({ pos, label: k.label ?? null, dest: cleanDestination(k.destination), blf: !!k.blf }));
      const want = nativeLines(info, keys, refs);
      const id = cfgId(p.deviceId);
      const cfg = (await this.wazo.provd<any>('GET', `/cfg_mgr/configs/${id}`).catch(() => null))?.config;
      if (!cfg) return { etat: want ? 'echec' : 'sans-objet', detail: want ? 'Le poste n’a pas encore sa configuration Telora' : undefined };
      if (String(cfg.raw_config?.X_telora_linekeys ?? '') === want) return { etat: 'inchange' };
      const raw = { ...(cfg.raw_config ?? {}) };
      if (want) raw.X_telora_linekeys = want; else delete raw.X_telora_linekeys;
      await this.wazo.provd('PUT', `/cfg_mgr/configs/${id}`, { config: { ...cfg, raw_config: raw } });
      await this.wazo.get(`/confd/1.1/devices/${p.deviceId}/synchronize`, x.t);
      return { etat: 'envoye' };
    } catch (e) {
      this.log.warn(`Touches natives : ${(e as Error).message}`);
      return { etat: 'echec', detail: (e as Error).message };
    }
  }
  private async done(x: Ctx, uuid: string) { const v = await this.render(x, uuid); return { ...v, push: await this.pushNative(x, uuid) }; }

  async isDect(user: AuthUser, id: string, uuid: string) {
    const postes = await this.clients.postes(user, id).catch(() => [] as Poste[]);
    return phoneInfo(posteOf(postes, uuid)?.model).dect;
  }

  private checkPos(pos: number) { if (!Number.isInteger(pos) || pos < 1 || pos > MAX_POS) throw bad(`Position de touche entre 1 et ${MAX_POS}`); }

  // L'utilisateur visé doit appartenir à ce client (lecture avec l'en-tête du client).
  private async target(x: Ctx, uuid: string) {
    const users = await this.items('/confd/1.1/users?recurse=false', x.t);
    const me = users.find((u) => u.uuid === uuid);
    if (!me) throw new NotFoundException('Utilisateur introuvable chez ce client');
    return { me, users };
  }
  private async current(x: Ctx, uuid: string) {
    const r = await this.wazo.get<any>(`/confd/1.1/users/${uuid}/funckeys`, x.t);
    const m = new Map<number, Raw>();
    for (const [p, k] of Object.entries<any>(r?.keys ?? {})) m.set(Number(p), k);
    return m;
  }

  private async refs(x: Ctx, users: any[], me: any, P: Map<string, Poste>): Promise<FkRefs> {
    const [groups, queues, confs, pagings, parks, agents, filters] = await Promise.all(
      ['groups', 'queues', 'conferences', 'pagings', 'parkinglots', 'agents', 'callfilters'].map((p) => this.opt(`/confd/1.1/${p}`, x.t)));
    const num = (o: any) => String(o?.extensions?.[0]?.exten ?? o?.number ?? '') || undefined;
    const byName = <T extends { name?: string; who?: string }>(l: T[]) => l.sort((a, b) => String(a.name ?? a.who).localeCompare(String(b.name ?? b.who), 'fr', { numeric: true }));
    const arr = (v: any) => (Array.isArray(v) ? v : v?.users ?? []);
    // Filtrage d'appels : seuls les filtrages où figure cette personne (sinon Wazo refuse la touche).
    const fm: FkRefs['filters'] = [];
    for (const f of filters) {
      const rec = arr(f.recipients), sur = arr(f.surrogates);
      if (![...rec, ...sur].some((u: any) => u.uuid === me.uuid)) continue;
      for (const s of sur) if (Number.isInteger(s.member_id)) fm.push({ memberId: s.member_id, name: f.name || `Filtrage ${f.id}`, who: full(s) });
    }
    const n = (v: any) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
    return {
      me: me.id,
      users: byName(users.map((u) => ({ id: u.id, who: full(u), ext: P.get(u.uuid)?.ext || undefined }))),
      groups: byName(groups.map((g) => ({ id: g.id, name: g.label || g.name || `Groupe ${g.id}`, num: num(g) }))),
      queues: byName(queues.map((q) => ({ id: q.id, name: q.label || q.name || `File ${q.id}`, num: num(q) }))),
      conferences: byName(confs.map((c) => ({ id: c.id, name: c.name || `Salle ${c.id}`, num: num(c) }))),
      pagings: byName(pagings.map((p) => ({ id: p.id, name: p.name || `Interphone ${p.number}`, num: num(p) }))),
      parkings: byName(parks.map((p) => ({ id: p.id, name: p.name || 'Parking', num: num(p), start: n(p.slots_start), end: n(p.slots_end) }))),
      agents: byName(agents.map((a) => ({ id: a.id, who: `${a.firstname ?? ''} ${a.lastname ?? ''}`.trim() || `Agent ${a.number}`, num: a.number ? String(a.number) : undefined }))),
      filters: fm,
    };
  }

  async view(user: AuthUser, id: string, uuid: string | null) { return this.render(await this.ctx(user, id), uuid); }

  private async render(x: Ctx, uuid: string | null) {
    const [users, postes] = await Promise.all([this.items('/confd/1.1/users?recurse=false', x.t), this.clients.postes(x.user, x.c.id).catch(() => [] as Poste[])]);
    const P = new Map<string, Poste>(); for (const p of postes) if (p.userUuid && !P.has(p.userUuid)) P.set(p.userUuid, posteOf(postes, p.userUuid));
    const withLine = users.filter((u) => P.has(u.uuid)).sort((a, b) => P.get(a.uuid)!.ext.localeCompare(P.get(b.uuid)!.ext, 'fr', { numeric: true }));
    const choices = withLine.map((u) => ({ uuid: u.uuid, who: full(u), ext: P.get(u.uuid)!.ext, dect: phoneInfo(P.get(u.uuid)!.model).dect }));
    const me = (uuid && users.find((u) => u.uuid === uuid)) || withLine.find((u) => !phoneInfo(P.get(u.uuid)!.model).dect) || withLine[0];
    if (!me) return { choices, sel: null, keys: [], refs: null, phone: null, max: MAX_POS, labelMax: LABEL_MAX };
    const [cur, refs] = await Promise.all([this.current(x, me.uuid), this.refs(x, users, me, P)]);
    const uuidOfId = new Map(users.map((u) => [u.id, u.uuid]));
    const noPhone = !P.get(me.uuid)?.deviceId;
    const phone = noPhone ? null : phoneInfo(P.get(me.uuid)?.model);
    const keys = [...cur.entries()].sort((a, b) => a[0] - b[0]).map(([pos, k]) => {
      const dest = cleanDestination(k.destination);
      const { title, sub } = describe(k.destination ?? {}, refs);
      const tu = dest?.type === 'user' ? uuidOfId.get(dest.user_id as number) : undefined;
      return { pos, inherited: !!k.inherited, blf: !!k.blf, label: k.label ?? '', dest, known: !!dest, title, sub,
        st: tu ? P.get(tu)?.st ?? 'none' : 'none', self: dest?.type === 'user' && dest.user_id === me.id, blfOk: dest ? supportsBlf(dest) : false, native: !!phone && !!nativeKey(phone, dest, !!k.blf, refs) };
    });
    const p = P.get(me.uuid);
    return { choices, sel: { uuid: me.uuid, who: full(me), ext: p?.ext ?? '', model: noPhone ? 'Aucun téléphone' : p?.model || 'Poste de bureau' }, keys, refs, phone, noPhone, max: MAX_POS, labelMax: LABEL_MAX };
  }

  // Ajouter ou modifier la touche d'une position.
  async save(user: AuthUser, id: string, uuid: string, pos: number, input: FkInput & { blf?: boolean; label?: string }, ip: string) {
    this.checkPos(pos);
    const x = await this.ctx(user, id, ip);
    const { me, users } = await this.target(x, uuid);
    await this.noDect(x, uuid);
    const postes = await this.clients.postes(user, id).catch(() => [] as Poste[]);
    const P = new Map<string, Poste>(); for (const p of postes) if (p.userUuid && !P.has(p.userUuid)) P.set(p.userUuid, p);
    const refs = await this.refs(x, users, me, P);
    const dest = buildDestination(input, refs);
    const label = cleanLabel(input.label) ?? describe(dest, refs).title.slice(0, LABEL_MAX);
    const blf = input.blf === true && supportsBlf(dest);
    const cur = await this.current(x, uuid);
    const k = destKey(dest);
    for (const [p, f] of cur) if (p !== pos && !f.inherited && destKey(cleanDestination(f.destination)) === k) throw bad(`Cette touche existe déjà en position ${p} : Wazo n’accepte pas deux touches identiques sur un poste`);
    const old = cur.get(pos);
    const sum = (d: any, l: string | null | undefined, b: boolean) => ({ type: TYPE_FR[d?.type as keyof typeof TYPE_FR] ?? d?.type, ...describe(d ?? {}, refs), libelle: l ?? '', supervision: b });
    await this.trace(x, old && !old.inherited ? 'Touche modifiée' : 'Touche ajoutée', `${full(me)} · touche ${pos}`,
      () => this.wazo.put(`/confd/1.1/users/${uuid}/funckeys/${pos}`, { blf, label, destination: dest }, x.t),
      old ? sum(old.destination, old.label, !!old.blf) : undefined, sum(dest, label, blf));
    return this.done(x, uuid);
  }

  // Touches demandées par Synapse, écrites d'un coup : collègues, puis numéros rapides.
  // was : ce que Synapse avait écrit la dernière fois. Si quelqu'un les a retouchées depuis,
  // on n'y touche pas (null).
  async apply(user: AuthUser, id: string, uuid: string, want: { blf: string[]; speed: { label: string; exten: string }[] }, was: string | null, ip: string): Promise<string | null> {
    const x = await this.ctx(user, id, ip);
    const { me, users } = await this.target(x, uuid);
    await this.noDect(x, uuid);
    const print = async () => JSON.stringify([...(await this.current(x, uuid)).entries()].filter(([, k]) => !k.inherited).sort((a, b) => a[0] - b[0]).map(([p, k]) => [p, !!k.blf, destKey(cleanDestination(k.destination))]));
    const now = await print();
    if (now !== '[]' && now !== was) return null;
    const safe = (l: string) => l.replace(/[\x00-\x1f;]/g, ' ').trim().slice(0, LABEL_MAX) || null;
    const seen = new Set<string>();
    const list = [
      ...want.blf.map((k) => users.find((u) => u.uuid === k)).filter((u) => u && u.uuid !== uuid).map((u) => ({ blf: true, label: safe(full(u)), destination: { type: 'user', user_id: u.id } as Record<string, unknown> })),
      ...want.speed.filter((k) => EXTEN.test(k.exten)).map((k) => ({ blf: false, label: safe(k.label), destination: { type: 'custom', exten: k.exten } as Record<string, unknown> })),
    ].filter((k) => { const d = destKey(k.destination as any); return !seen.has(d) && !!seen.add(d); }).slice(0, MAX_POS);
    if (now === '[]' && !list.length) return now;
    await this.trace(x, 'Touches reçues de Synapse', full(me), () => this.wazo.put(`/confd/1.1/users/${uuid}/funckeys`, { keys: Object.fromEntries(list.map((k, i) => [String(i + 1), k])) }, x.t), undefined, { touches: list.length });
    const out = await print();
    await this.pushNative(x, uuid);
    return out;
  }

  async remove(user: AuthUser, id: string, uuid: string, pos: number, ip: string) {
    this.checkPos(pos);
    const x = await this.ctx(user, id, ip);
    const { me, users } = await this.target(x, uuid);
    const cur = await this.current(x, uuid);
    const old = cur.get(pos);
    if (!old) throw new NotFoundException('Aucune touche à cette position');
    if (old.inherited) throw bad('Cette touche vient du modèle de touches partagé : elle se retire dans le modèle, pas sur le poste');
    const refs = { users: users.map((u) => ({ id: u.id, who: full(u) })) };
    await this.trace(x, 'Touche supprimée', `${full(me)} · touche ${pos}`, () => this.wazo.call('DELETE', `/confd/1.1/users/${uuid}/funckeys/${pos}`, { tenant: x.t }),
      { ...describe(old.destination ?? {}, refs), libelle: old.label ?? '' });
    return this.done(x, uuid);
  }

  // Glisser-déposer : la touche part sur une position libre, ou échange sa place avec celle qui l'occupe.
  async move(user: AuthUser, id: string, uuid: string, from: number, to: number, ip: string) {
    this.checkPos(from); this.checkPos(to);
    if (from === to) throw bad('La touche est déjà à cette position');
    const x = await this.ctx(user, id, ip);
    const { me } = await this.target(x, uuid);
    await this.noDect(x, uuid);
    const cur = await this.current(x, uuid);
    const a = cur.get(from), b = cur.get(to);
    if (!a) throw new NotFoundException('Aucune touche à déplacer');
    if (a.inherited || b?.inherited) throw bad('Les touches du modèle partagé ne se déplacent pas depuis le poste');
    // Seules les touches propres au poste sont renvoyées ; celles du modèle partagé restent où elles sont.
    const keys: Record<string, { blf: boolean; label: string | null; destination: Record<string, unknown> }> = {};
    for (const [p, k] of cur) {
      if (k.inherited) continue;
      const d = cleanDestination(k.destination);
      if (!d) throw bad(`La touche ${p} a un type inconnu de Telora : déplacement annulé pour ne rien perdre`);
      const np = p === from ? to : p === to ? from : p;
      keys[String(np)] = { blf: !!k.blf && supportsBlf(d), label: k.label ?? null, destination: d };
    }
    await this.trace(x, b ? 'Touches échangées' : 'Touche déplacée', `${full(me)} · touche ${from} vers ${to}`,
      () => this.wazo.put(`/confd/1.1/users/${uuid}/funckeys`, { keys }, x.t), { de: from, vers: to }, { echange: !!b });
    return this.done(x, uuid);
  }
}
