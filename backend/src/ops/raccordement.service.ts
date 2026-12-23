import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import {
  EMERGENCY, OUT_PREFIXES, PRESETS, RISK_LABEL, bestMatch, checkPattern, classify, detectPresets, dialable, normCid,
  presetPatterns, riskOf, type Pattern, type Risk,
} from './raccordement.rules';
import {
  CODECS, KNOWN, MANAGED, baseCodecs, models, SECS, build, checkTrunk, currentPassword, generate, normParams, optsOf, readOpts, readParams, safeParams,
  type Opts, type Sec, type TrunkInput, type TrunkMeta, type TrunkParams,
} from './trunk.rules';
import { addPattern, contextsOf, ensureOutContext, patternsOf, removePattern } from './raccordement.wazo';

// Trunk d'un client (réservé aux équipes GC) : trunks SIP, sorties (outcalls)
// et leurs motifs, autorisations à risque, test de bout en bout. Tout est
// écrit dans Wazo tout de suite (pas de brouillon : un trunk à moitié publié
// ne sert à rien) et chaque action est tracée dans le journal.
// Le mot de passe SIP ne quitte jamais Wazo : l'écran reçoit « défini ».

type Ctx = { c: { id: string; wazoTenantUuid: string; wazoContext: string; meta: any; mainNumber: string | null }; t: string; user: AuthUser; ip: string };
type Allow = { by: string; at: string; reason: string };
type RaccMeta = { trunks?: Record<string, TrunkMeta>; allow?: Partial<Record<Risk, Allow>> };
const rows = (o: Opts) => o.map(([k, v]) => ({ k, v }));
const tuples = (o: Record<Sec, { k: string; v: string }[]>) => Object.fromEntries(SECS.map((s) => [s, o[s].map((r) => [r.k, r.v])])) as Record<Sec, Opts>;
export interface OutcallInput { name: string; enabled: boolean; presets: string[]; outPrefix: string; custom: Pattern[]; callerId?: string; trunkIds: number[] }
type Step = { s: 'ok' | 'warn' | 'bad'; l: string; d?: string };

const rnd = (n: number) => Array.from({ length: n }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[randomInt(32)]).join('');
const tname = (t: any) => t?.endpoint_sip?.label || t?.endpoint_sip?.name || t?.endpoint_custom?.interface || `Trunk ${t?.id}`;
const full = (u: any) => `${u?.firstname ?? ''} ${u?.lastname ?? ''}`.trim() || 'Sans nom';
const fmt = (n: string) => (/^0\d{9}$/.test(n) ? n.replace(/(\d{2})(?=\d)/g, '$1 ') : n);

@Injectable()
export class RaccordementService {
  private log = new Logger('Raccordement');
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService, private clients: ClientsService) {}

  private async ctx(user: AuthUser, id: string, ip = ''): Promise<Ctx> {
    if (user.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC');
    const c = (await this.clients.get(user, id)) as any;
    return { c, t: c.wazoTenantUuid, user, ip };
  }
  private items = async (path: string, t: string) => ((await this.wazo.get<{ items: any[] }>(path, t))?.items ?? []);
  private async trace(x: Ctx, action: string, target: string, fn: () => Promise<unknown>, before?: unknown, after?: unknown) {
    try { await fn(); await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.c.id, ip: x.ip, before, after }); }
    catch (e) { await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.c.id, ip: x.ip, ok: false, after: { erreur: (e as Error).message } }); throw e; }
  }
  private meta(x: Ctx): RaccMeta { return ((x.c.meta ?? {}) as any).racc ?? {}; }
  private async saveMeta(x: Ctx, racc: RaccMeta) {
    const meta = { ...((x.c.meta ?? {}) as any), racc };
    await this.prisma.client.update({ where: { id: x.c.id }, data: { meta } as any });
    x.c.meta = meta;
  }
  // État d'enregistrement en direct (wazo-calld). Absent : l'écran le dit.
  private async status(t: string): Promise<[Map<number, { registered: boolean; calls: number }>, string | null]> {
    try {
      const r = await this.items('/calld/1.0/trunks?recurse=false', t);
      return [new Map(r.map((s) => [Number(s.id), { registered: !!s.registered, calls: Number(s.current_call_count ?? 0) }])), null];
    } catch (e) { this.log.warn(`Statut des trunks : ${(e as Error).message}`); return [new Map(), 'Le statut en direct des trunks est indisponible (wazo-calld)']; }
  }

  // ===== Lecture =====
  async read(user: AuthUser, id: string) { return this.view(await this.ctx(user, id)); }
  private async view(x: Ctx) {
    const [ctxs, trunks, outcalls, [st, statusErr], L] = await Promise.all([contextsOf(this.wazo, x.t), this.items('/confd/1.1/trunks', x.t), this.items('/confd/1.1/outcalls', x.t), this.status(x.t), this.sipLists(x)]);
    const internal = ctxs.find((c) => c.name === x.c.wazoContext);
    const out = ctxs.find((c) => c.type === 'outcall');
    const inc = internal ? (await this.wazo.get<any>(`/confd/1.1/contexts/${internal.id}`, x.t).catch(() => null))?.contexts ?? [] : [];
    const m = this.meta(x);
    const tv = await Promise.all(trunks.map(async (t) => {
      const ep = t.endpoint_sip?.uuid ? await this.wazo.get<any>(`/confd/1.1/endpoints/sip/${t.endpoint_sip.uuid}`, x.t).catch(() => null) : null;
      const s = st.get(Number(t.id));
      const base = { id: t.id, label: tname(t), sip: !!ep, context: t.context ?? '', status: s ? { registered: s.registered, calls: s.calls } : null,
        outcalls: (t.outcalls ?? []).map((o: any) => o.name ?? o.label ?? `Sortie ${o.id}`) };
      if (!ep) return { ...base, model: m.trunks?.[t.id]?.model ?? 'generic', register: false, host: '', number: '', callerId: m.trunks?.[t.id]?.cid ?? '', codecs: [] };
      const { hasPassword, ...params } = readParams(ep, t, m.trunks?.[t.id]);
      const { opts, foreign } = readOpts(ep, params);
      return { ...base, name: String(ep.name ?? ''), model: params.model, register: params.register, host: params.host, number: params.number, callerId: params.callerId, codecs: params.codecs,
        params, hasPassword, opts, foreign: Object.fromEntries(SECS.map((k) => [k, rows(foreign[k])])),
        templates: (ep.templates ?? []).map((g: any) => String(g.uuid)), transport: params.transport };
    }));
    const ov = outcalls.map((o) => {
      const pats = patternsOf(o); const d = detectPresets(pats);
      const cids = pats.map((p) => p.cid).filter(Boolean);
      return { id: o.id, name: o.name || o.label || `Sortie ${o.id}`, enabled: o.enabled !== false, trunks: (o.trunks ?? []).map((t: any) => Number(t.id)),
        presets: d.presets, outPrefix: d.outPrefix, custom: d.custom.map((p) => ({ exten: p.exten, strip: p.strip, ext: p.ext, risk: riskOf(p) })),
        callerId: cids[0] ? fmt(normCid(cids[0]) && normCid(cids[0]) !== 'invalide' ? normCid(cids[0])! : cids[0]) : '', count: pats.length,
        emergency: EMERGENCY.every((e) => pats.some((p) => p.exten === e)) };
    });
    return {
      ctx: { internal: internal?.name ?? null, out: out?.name ?? null, included: !!out && inc.some((c: any) => c.id === out.id) },
      trunks: tv, outcalls: ov, statusErr, mainNumber: x.c.mainNumber ?? '',
      presets: PRESETS.map((p) => ({ k: p.k, l: p.l, d: p.d, risk: p.risk ?? null, forced: !!p.forced, def: p.def, n: p.patterns.length })),
      allow: { premium: m.allow?.premium ?? null, world: m.allow?.world ?? null }, outPrefixes: OUT_PREFIXES,
      sip: { models: models(), codecs: CODECS, base: baseCodecs(), keys: Object.fromEntries(SECS.map((k) => [k, KNOWN[k].filter((y) => !MANAGED[k].includes(y))])),
        transports: L.transports, templates: L.templates, incalls: L.incalls, defTemplates: { global: L.global, reg: L.reg } },
    };
  }

  // ===== Trunks =====
  // Ce que Wazo propose à ce client : transports, modèles SIP parents, contextes entrants.
  private async sipLists(x: Ctx) {
    const [ten, tpls, trs, ctxs] = await Promise.all([
      this.wazo.get<any>(`/confd/1.1/tenants/${x.t}`, x.t).catch(() => null),
      this.items('/confd/1.1/endpoints/sip/templates?recurse=false', x.t).catch(() => []),
      this.items('/confd/1.1/sip/transports', x.t).catch(() => []),
      contextsOf(this.wazo, x.t).catch(() => []),
    ]);
    const byLabel = (l: string) => tpls.find((g) => g.label === l)?.uuid ?? null;
    return {
      templates: tpls.map((g) => ({ uuid: String(g.uuid), label: String(g.label || g.name || g.uuid) })),
      transports: trs.map((r) => String(r.name).replace(/^transport-/, '')).filter((n) => ['udp', 'tcp', 'tls'].includes(n)),
      trUuid: Object.fromEntries(trs.map((r) => [String(r.name), String(r.uuid)])) as Record<string, string>,
      incalls: ctxs.filter((c) => c.type === 'incall').map((c) => String(c.name)),
      global: (ten?.global_sip_template_uuid ?? byLabel('global')) as string | null, reg: (ten?.registration_trunk_sip_template_uuid ?? byLabel('registration_trunk')) as string | null,
    };
  }
  // Transport, modèles parents et contexte entrant : seulement ce que Wazo connaît pour ce client.
  // Le contexte d'un trunk est toujours un contexte d'appels entrants (jamais l'interne ni le sortant).
  private async sipPrereq(x: Ctx, p: TrunkParams, t: TrunkInput) {
    const L = await this.sipLists(x);
    const transport = L.trUuid[`transport-${p.transport}`];
    if (!transport) throw new BadRequestException(`Le transport ${p.transport.toUpperCase()} n’existe pas dans Wazo (transport-${p.transport}) : choisis UDP ou crée-le d’abord dans Wazo`);
    if (t.templates) {
      if (t.templates.length > 4) throw new BadRequestException('Quatre modèles parents au plus');
      for (const u of t.templates) if (!L.templates.some((g) => g.uuid === u)) throw new BadRequestException('Modèle parent inconnu dans Wazo');
    }
    const def = [L.global, p.register ? L.reg : null].filter((u): u is string => !!u);
    if (t.context && !L.incalls.includes(t.context)) throw new BadRequestException('Contexte entrant : choisis un contexte d’appels entrants de ce client');
    return { transport, templates: t.templates ? [...new Set(t.templates)] : null, def, context: t.context || null, incall: L.incalls[0] ?? null };
  }
  private input(t: TrunkInput, creating: boolean) {
    const p = normParams(t); const o = optsOf(t);
    const e = checkTrunk(t, p, o, creating); if (e) throw new BadRequestException(e);
    return { p, o };
  }
  private async saveTrunkMeta(x: Ctx, trunkId: number, p: TrunkParams) {
    const m = this.meta(x); await this.saveMeta(x, { ...m, trunks: { ...(m.trunks ?? {}), [String(trunkId)]: { model: p.model, cid: p.callerId, number: p.number } } });
  }

  // Aperçu des options du modèle pour l'écran Avancé (rien n'est écrit, aucun mot de passe).
  async preview(user: AuthUser, id: string, input: TrunkInput) {
    await this.ctx(user, id);
    const p = normParams(input); const o = optsOf(input);
    const g = generate(p, null);
    return { err: checkTrunk(input, p, o, false), label: p.label, gen: Object.fromEntries(SECS.map((s) => [s, rows(g[s])])) };
  }

  async createTrunk(user: AuthUser, id: string, input: TrunkInput, ip: string) {
    const x = await this.ctx(user, id, ip); const { p, o } = this.input(input, true);
    const pre = await this.sipPrereq(x, p, input);
    let trunkId: number | null = null;
    await this.trace(x, 'Trunk créé', p.label, async () => {
      try {
        const tr = await this.wazo.post<any>('/confd/1.1/trunks', { context: pre.context ?? pre.incall, outgoing_caller_id_format: p.cidFormat }, x.t);
        trunkId = tr.id;
        const ep = await this.wazo.post<any>('/confd/1.1/endpoints/sip', { name: `trk-${rnd(10)}`, label: p.label, templates: (pre.templates ?? pre.def).map((uuid) => ({ uuid })),
          transport: { uuid: pre.transport }, ...build(p, o, input.password ?? null) }, x.t);
        await this.wazo.put(`/confd/1.1/trunks/${tr.id}/endpoints/sip/${ep.uuid}`, undefined, x.t);
      } catch (e) {
        // Jamais de trunk à moitié créé : on défait ce qui a été fait.
        if (trunkId) await this.wazo.del(`/confd/1.1/trunks/${trunkId}`, x.t).catch(() => undefined);
        throw e;
      }
      await this.saveTrunkMeta(x, trunkId!, p);
    }, undefined, safeParams(p, o));
    return { ...(await this.view(x)), created: trunkId };
  }

  async updateTrunk(user: AuthUser, id: string, trunkId: number, input: TrunkInput, ip: string) {
    const x = await this.ctx(user, id, ip); const { p, o } = this.input(input, false);
    const cur = await this.wazo.get<any>(`/confd/1.1/trunks/${trunkId}`, x.t); // 404 si le trunk n'est pas à ce client
    if (!cur.endpoint_sip?.uuid) throw new BadRequestException('Ce trunk n’est pas un trunk SIP : il se règle dans Wazo');
    const ep = await this.wazo.get<any>(`/confd/1.1/endpoints/sip/${cur.endpoint_sip.uuid}`, x.t);
    const pw = input.password || currentPassword(ep);
    if (p.username && !pw) throw new BadRequestException('Aucun mot de passe enregistré : saisis-le');
    const pre = await this.sipPrereq(x, p, input);
    const { hasPassword: _h, ...before } = readParams(ep, cur, this.meta(x).trunks?.[trunkId]);
    const old = readOpts(ep, before);
    const templates = pre.templates ?? (ep.templates?.length ? ep.templates.map((g: any) => String(g.uuid)) : pre.def);
    await this.trace(x, 'Trunk modifié', p.label, async () => {
      // Les options posées dans Wazo hors de Telora sont gardées telles quelles.
      await this.wazo.put(`/confd/1.1/endpoints/sip/${ep.uuid}`, { name: ep.name, label: p.label, templates: templates.map((uuid: string) => ({ uuid })), transport: { uuid: pre.transport },
        ...build(p, o, pw, old.foreign) }, x.t);
      await this.wazo.put(`/confd/1.1/trunks/${trunkId}`, { context: pre.context ?? cur.context ?? pre.incall, outgoing_caller_id_format: p.cidFormat }, x.t);
      await this.saveTrunkMeta(x, trunkId, p);
    }, safeParams(before, tuples(old.opts)), { ...safeParams(p, o), motDePasseChange: !!input.password });
    return this.view(x);
  }

  async deleteTrunk(user: AuthUser, id: string, trunkId: number, ip: string) {
    const x = await this.ctx(user, id, ip);
    const cur = await this.wazo.get<any>(`/confd/1.1/trunks/${trunkId}`, x.t);
    const used = (await this.items('/confd/1.1/outcalls', x.t)).filter((o) => (o.trunks ?? []).some((t: any) => Number(t.id) === trunkId));
    if (used.length) throw new ConflictException(`Ce trunk sert encore à : ${used.map((o) => o.name).join(', ')}. Retire-le d’abord de ces sorties.`);
    await this.trace(x, 'Trunk supprimé', tname(cur), async () => {
      await this.wazo.del(`/confd/1.1/trunks/${trunkId}`, x.t);
      const m = this.meta(x); const trunks = { ...(m.trunks ?? {}) }; delete trunks[String(trunkId)]; await this.saveMeta(x, { ...m, trunks });
    });
    return this.view(x);
  }

  // ===== Sorties =====
  private desired(x: Ctx, o: OutcallInput, withUrg: boolean): Pattern[] {
    if (!OUT_PREFIXES.includes(o.outPrefix)) throw new BadRequestException('Préfixe de sortie inconnu');
    const allow = this.meta(x).allow ?? {};
    const list: Pattern[] = [];
    for (const k of new Set(o.presets)) {
      const p = PRESETS.find((y) => y.k === k); if (!p) throw new BadRequestException(`Modèle inconnu : ${k}`);
      if (p.forced) continue;
      if (p.risk && !allow[p.risk]) throw new BadRequestException(`« ${p.l} » est bloqué : active d’abord l’autorisation pour ${RISK_LABEL[p.risk]} (raison obligatoire, tracée)`);
      list.push(...presetPatterns(k, o.outPrefix));
    }
    for (const c of o.custom) {
      const pt = { exten: c.exten.trim(), strip: Number(c.strip ?? 0), ext: (c.ext ?? '').trim() };
      const e = checkPattern(pt); if (e) throw new BadRequestException(e);
      for (const r of riskOf(pt)) if (!allow[r]) throw new BadRequestException(`Le motif ${pt.exten} laisse passer ${RISK_LABEL[r]} : bloqué tant que l’autorisation n’est pas activée`);
      list.push(pt);
    }
    if (withUrg) list.unshift(...presetPatterns('urg'));
    const seen = new Set<string>();
    for (const p of list) { if (seen.has(p.exten)) throw new BadRequestException(`Le motif ${p.exten} est en double`); seen.add(p.exten); }
    if (list.length > 120) throw new BadRequestException('120 motifs au plus par sortie');
    return list;
  }

  // Met une sortie de Wazo dans l'état voulu : réglages, trunks dans l'ordre, motifs.
  private async apply(x: Ctx, oid: number, cur: any | null, o: OutcallInput, want: Pattern[], cid: string | null, outCtx: string) {
    if (cur) await this.wazo.put(`/confd/1.1/outcalls/${oid}`, { name: o.name, enabled: o.enabled }, x.t);
    await this.wazo.put(`/confd/1.1/outcalls/${oid}/trunks`, { trunks: o.trunkIds.map((id) => ({ id })) }, x.t);
    const have = cur ? patternsOf(cur) : [];
    for (const h of have) if (!want.some((w) => w.exten === h.exten)) await removePattern(this.wazo, x.t, oid, h.id);
    for (const w of want) {
      const h = have.find((y) => y.exten === w.exten);
      if (!h) await addPattern(this.wazo, x.t, oid, outCtx, w, cid);
      else if (h.strip !== w.strip || h.ext !== w.ext || (h.cid || null) !== cid) await this.wazo.put(`/confd/1.1/outcalls/${oid}/extensions/${h.id}`, { caller_id: cid, external_prefix: w.ext || null, strip_digits: w.strip }, x.t);
    }
  }

  async saveOutcall(user: AuthUser, id: string, oid: number | null, o: OutcallInput, ip: string) {
    const x = await this.ctx(user, id, ip);
    const cidN = normCid(o.callerId);
    if (cidN === 'invalide') throw new BadRequestException('Numéro présenté : 10 chiffres attendus, par exemple 02 41 63 55 70');
    if (new Set(o.trunkIds).size !== o.trunkIds.length) throw new BadRequestException('Un trunk ne peut apparaître qu’une fois');
    const [outcalls, trunks] = await Promise.all([this.items('/confd/1.1/outcalls', x.t), this.items('/confd/1.1/trunks', x.t)]);
    const cur = oid === null ? null : outcalls.find((y) => Number(y.id) === oid);
    if (oid !== null && !cur) throw new NotFoundException('Sortie introuvable');
    for (const tid of o.trunkIds) if (!trunks.some((t) => Number(t.id) === tid)) throw new BadRequestException(`Trunk ${tid} introuvable chez ce client`);
    if (outcalls.some((y) => y.name === o.name && Number(y.id) !== oid)) throw new ConflictException('Une sortie porte déjà ce nom');
    // Les urgences vivent dans une seule sortie : la première qui les porte, sinon celle-ci.
    const holder = outcalls.find((y) => patternsOf(y).some((p) => p.exten === '112'));
    const want = this.desired(x, o, !holder || Number(holder.id) === oid);
    const others = new Map<string, string>();
    for (const y of outcalls) if (Number(y.id) !== oid) for (const p of patternsOf(y)) others.set(p.exten, y.name);
    for (const w of want) if (others.has(w.exten)) throw new ConflictException(`Le motif ${w.exten} est déjà dans la sortie « ${others.get(w.exten)} »`);
    const tn = o.trunkIds.map((tid) => tname(trunks.find((t) => Number(t.id) === tid)));
    let newId = oid;
    await this.trace(x, oid === null ? 'Sortie créée' : 'Sortie modifiée', o.name, async () => {
      const { out } = await ensureOutContext(this.wazo, x.t, x.c.wazoContext);
      if (oid === null) newId = (await this.wazo.post<any>('/confd/1.1/outcalls', { name: o.name, description: 'Créée par Telora', internal_caller_id: false, enabled: o.enabled }, x.t)).id;
      await this.apply(x, newId!, cur, o, want, cidN, out.name);
    }, cur ? { motifs: patternsOf(cur).map((p) => p.exten), trunks: (cur.trunks ?? []).map(tname), active: cur.enabled !== false } : undefined,
    { motifs: want.map((p) => p.exten), trunks: tn, numero: cidN, active: o.enabled });
    return { ...(await this.view(x)), saved: newId };
  }

  async reorder(user: AuthUser, id: string, oid: number, trunkIds: number[], ip: string) {
    const x = await this.ctx(user, id, ip);
    const [o, trunks] = await Promise.all([this.wazo.get<any>(`/confd/1.1/outcalls/${oid}`, x.t), this.items('/confd/1.1/trunks', x.t)]);
    if (new Set(trunkIds).size !== trunkIds.length) throw new BadRequestException('Un trunk ne peut apparaître qu’une fois');
    for (const tid of trunkIds) if (!trunks.some((t) => Number(t.id) === tid)) throw new BadRequestException(`Trunk ${tid} introuvable chez ce client`);
    const tn = trunkIds.map((tid) => tname(trunks.find((t) => Number(t.id) === tid)));
    await this.trace(x, 'Ordre des trunks modifié', o.name, () => this.wazo.put(`/confd/1.1/outcalls/${oid}/trunks`, { trunks: trunkIds.map((tid) => ({ id: tid })) }, x.t),
      { trunks: (o.trunks ?? []).map(tname) }, { trunks: tn });
    return this.view(x);
  }

  async deleteOutcall(user: AuthUser, id: string, oid: number, ip: string) {
    const x = await this.ctx(user, id, ip);
    const outcalls = await this.items('/confd/1.1/outcalls', x.t);
    const o = outcalls.find((y) => Number(y.id) === oid); if (!o) throw new NotFoundException('Sortie introuvable');
    const pats = patternsOf(o);
    const heir = pats.some((p) => p.exten === '112') ? outcalls.find((y) => Number(y.id) !== oid) : null;
    await this.trace(x, 'Sortie supprimée', o.name, async () => {
      for (const p of pats) await removePattern(this.wazo, x.t, oid, p.id);
      await this.wazo.del(`/confd/1.1/outcalls/${oid}`, x.t);
      // Les urgences passent à la sortie suivante : elles ne disparaissent jamais tant qu'il en reste une.
      if (heir) {
        const out = (await contextsOf(this.wazo, x.t)).find((c) => c.type === 'outcall');
        const cid = patternsOf(heir).find((p) => p.cid)?.cid || null;
        const have = new Set(patternsOf(heir).map((p) => p.exten));
        for (const p of presetPatterns('urg')) if (!have.has(p.exten)) await addPattern(this.wazo, x.t, Number(heir.id), out.name, p, cid);
      }
    }, { motifs: pats.map((p) => p.exten), trunks: (o.trunks ?? []).map(tname) }, heir ? { urgencesVers: heir.name } : undefined);
    return this.view(x);
  }

  // ===== Autorisations à risque (surtaxés, international hors Europe) =====
  async setAllow(user: AuthUser, id: string, kind: Risk, enabled: boolean, reason: string | undefined, ip: string) {
    const x = await this.ctx(user, id, ip);
    const m = this.meta(x);
    if (enabled) {
      const r = (reason ?? '').trim();
      if (r.length < 10) throw new BadRequestException('Indique la raison (10 caractères au moins) : elle reste dans le journal');
      await this.trace(x, `Autorisation activée : ${RISK_LABEL[kind]}`, r, () => this.saveMeta(x, { ...m, allow: { ...(m.allow ?? {}), [kind]: { by: user.name, at: new Date().toISOString(), reason: r } } }), undefined, { raison: r });
      return this.view(x);
    }
    // Retirer l'autorisation retire aussi tout motif qui en dépendait.
    const outcalls = await this.items('/confd/1.1/outcalls', x.t); const removed: string[] = [];
    await this.trace(x, `Autorisation retirée : ${RISK_LABEL[kind]}`, x.c.id, async () => {
      for (const o of outcalls) for (const p of patternsOf(o)) if (riskOf(p).includes(kind)) { await removePattern(this.wazo, x.t, Number(o.id), p.id); removed.push(`${o.name} : ${p.exten}`); }
      const allow = { ...(m.allow ?? {}) }; delete allow[kind]; await this.saveMeta(x, { ...m, allow });
    }, m.allow?.[kind] ?? undefined, { motifsRetires: removed });
    return this.view(x);
  }

  // ===== Réparation : contexte sortant et renvois mal formés =====
  async repair(user: AuthUser, id: string, ip: string) {
    const x = await this.ctx(user, id, ip);
    const fixed: string[] = []; let res: any = null;
    await this.trace(x, 'Raccordement réparé', x.c.wazoContext, async () => {
      res = await ensureOutContext(this.wazo, x.t, x.c.wazoContext);
      for (const u of await this.items('/confd/1.1/users?recurse=false', x.t)) {
        const fb = await this.wazo.get<any>(`/confd/1.1/users/${u.uuid}/fallbacks`, x.t).catch(() => null);
        if (!fb) continue;
        let changed = false; const next = { ...fb };
        for (const k of ['noanswer_destination', 'busy_destination', 'congestion_destination', 'fail_destination']) {
          const d = fb[k];
          if (d?.type === 'outcall' && d.exten) { next[k] = { type: 'extension', exten: String(d.exten), context: x.c.wazoContext }; changed = true; }
        }
        if (changed) { await this.wazo.put(`/confd/1.1/users/${u.uuid}/fallbacks`, next, x.t); fixed.push(full(u)); }
      }
    }, undefined, { contexteCree: !!res?.created, contexteRelie: !!res?.linked, renvoisRepares: fixed });
    return { ...(await this.view(x)), fixed };
  }

  // ===== Test : un utilisateur de ce client peut-il joindre ce numéro ? =====
  async test(user: AuthUser, id: string, number: string | undefined, ip: string) {
    const x = await this.ctx(user, id, ip);
    const n = dialable(number || '0612345678');
    const steps: Step[] = []; let fixable = false;
    const [ctxs, outcalls, trunks, lines, users, [st, stErr]] = await Promise.all([contextsOf(this.wazo, x.t), this.items('/confd/1.1/outcalls', x.t), this.items('/confd/1.1/trunks', x.t),
      this.items('/confd/1.1/lines?recurse=false', x.t).catch(() => []), this.items('/confd/1.1/users?recurse=false', x.t).catch(() => []), this.status(x.t)]);
    const internal = ctxs.find((c) => c.name === x.c.wazoContext);
    const out = ctxs.find((c) => c.type === 'outcall');
    // 1. Contexte interne et lignes
    if (!internal) steps.push({ s: 'bad', l: 'Contexte interne introuvable', d: `Telora attend ${x.c.wazoContext} : la fiche client et Wazo ne correspondent plus` });
    else {
      const elsewhere = lines.filter((l) => l.context && l.context !== internal.name);
      steps.push(elsewhere.length ? { s: 'warn', l: `${elsewhere.length} ligne(s) hors du contexte interne`, d: 'Ces postes ne suivront pas les sorties de ce client' } : { s: 'ok', l: 'Les postes sont dans le contexte interne du client', d: `${lines.length} ligne(s)` });
    }
    // 2. Contexte sortant inclus
    const inc = internal ? (await this.wazo.get<any>(`/confd/1.1/contexts/${internal.id}`, x.t).catch(() => null))?.contexts ?? [] : [];
    if (!out) { steps.push({ s: 'bad', l: 'Pas de contexte sortant', d: 'Aucun numéro externe ne peut être composé, renvois compris. « Réparer » le crée.' }); fixable = true; }
    else if (!inc.some((c: any) => c.id === out.id)) { steps.push({ s: 'bad', l: 'Le contexte sortant n’est pas relié au contexte interne', d: 'Les postes ne voient pas les sorties. « Réparer » les relie.' }); fixable = true; }
    else steps.push({ s: 'ok', l: 'Le contexte sortant est relié au contexte interne' });
    // 3. Sortie qui connaît le numéro
    const all = outcalls.flatMap((o) => patternsOf(o).map((p) => ({ ...p, o })));
    const hit = bestMatch(all.filter((p) => p.o.enabled !== false), n);
    const blocked = classify(n);
    let path: any = { number: n, outcall: null, trunk: null, registered: null };
    if (!hit) {
      const off = bestMatch(all, n);
      steps.push({ s: 'bad', l: off ? `La sortie « ${off.o.name} » qui connaît ce numéro est désactivée` : `Aucune sortie ne connaît le ${n}`,
        d: blocked.length ? `Ce numéro est bloqué volontairement (${blocked.map((r) => RISK_LABEL[r]).join(', ')})` : 'Ajoute un modèle ou un motif à une sortie' });
    } else {
      path = { ...path, outcall: hit.o.name, pattern: hit.exten, sent: (hit.ext || '') + n.slice(hit.strip || 0) };
      steps.push({ s: 'ok', l: `Sortie « ${hit.o.name} », motif ${hit.exten}`, d: `L’opérateur reçoit ${path.sent}` });
      steps.push(hit.cid ? { s: 'ok', l: `Numéro présenté : ${fmt(normCid(hit.cid) && normCid(hit.cid) !== 'invalide' ? normCid(hit.cid)! : hit.cid)}` } : { s: 'warn', l: 'Aucun numéro présenté sur ce motif', d: 'L’opérateur peut refuser l’appel : présente le numéro principal du client' });
      // 4. Trunks de la sortie
      const tr = (hit.o.trunks ?? []).map((t: any) => trunks.find((y) => Number(y.id) === Number(t.id)) ?? t);
      if (!tr.length) steps.push({ s: 'bad', l: 'Aucun trunk sur cette sortie : l’appel ne sort pas', d: 'Crée le trunk de l’opérateur puis ajoute-le à la sortie' });
      for (const [i, t] of tr.entries()) {
        const ep = t.endpoint_sip?.uuid ? await this.wazo.get<any>(`/confd/1.1/endpoints/sip/${t.endpoint_sip.uuid}`, x.t).catch(() => null) : null;
        const r = ep ? readParams(ep, t, this.meta(x).trunks?.[t.id]) : null; const s = st.get(Number(t.id)); const who = `${i === 0 ? 'Trunk principal' : 'Trunk de secours'} « ${tname(t)} »`;
        if (i === 0 && r?.callerId && hit.cid && normCid(hit.cid) !== normCid(r.callerId)) steps.push({ s: 'warn', l: `Numéro présenté de la sortie différent de celui du trunk (${fmt(r.callerId)})`, d: 'L’opérateur peut refuser un numéro qui n’est pas rattaché à ce trunk' });
        if (i === 0) path = { ...path, trunk: tname(t), registered: s?.registered ?? null };
        if (!r) steps.push({ s: 'warn', l: `${who} : trunk non SIP`, d: 'Telora ne sait pas le vérifier' });
        else if (!r.register) steps.push({ s: 'warn', l: `${who} : sans enregistrement`, d: 'L’opérateur doit reconnaître l’adresse IP publique du serveur Wazo' });
        else if (!s) steps.push({ s: 'warn', l: `${who} : statut inconnu`, d: stErr ?? 'wazo-calld ne connaît pas ce trunk : Asterisk n’a peut-être pas rechargé sa configuration' });
        else steps.push(s.registered ? { s: 'ok', l: `${who} : enregistré chez l’opérateur` } : { s: i === 0 ? 'bad' : 'warn', l: `${who} : pas enregistré`, d: 'Vérifie le serveur, l’identifiant, le mot de passe et que le pare-feu laisse passer le SIP' });
        if (r && !r.codecs.includes('alaw')) steps.push({ s: 'warn', l: `${who} : G.711 A (alaw) absent`, d: 'Les opérateurs français l’attendent presque toujours' });
      }
    }
    // 5. Urgences
    const urg = EMERGENCY.filter((e) => !all.some((p) => p.exten === e && p.o.enabled !== false && (p.o.trunks ?? []).length));
    steps.push(urg.length ? { s: 'bad', l: `Urgences non joignables : ${urg.join(', ')}`, d: 'Il faut une sortie active avec un trunk qui porte les urgences' } : { s: 'ok', l: 'Les numéros d’urgence sortent' });
    if (internal) {
      const exts = await this.items(`/confd/1.1/extensions?context=${encodeURIComponent(internal.name)}&recurse=false`, x.t).catch(() => []);
      const clash = exts.filter((e) => e.context === internal.name && EMERGENCY.includes(String(e.exten)));
      if (clash.length) steps.push({ s: 'bad', l: `Numéro interne ${clash.map((e) => e.exten).join(', ')} = numéro d’urgence`, d: 'Composé depuis un poste, il sonne en interne au lieu des secours : change ce numéro interne' });
    }
    // 6. Renvois vers l'extérieur
    const fw = await Promise.all(users.map(async (u) => ({ u, f: await this.wazo.get<any>(`/confd/1.1/users/${u.uuid}/forwards`, x.t).catch(() => null), fb: await this.wazo.get<any>(`/confd/1.1/users/${u.uuid}/fallbacks`, x.t).catch(() => null) })));
    for (const { u, f, fb } of fw) {
      for (const [k, l] of [['unconditional', 'immédiat'], ['busy', 'si occupé'], ['noanswer', 'sans réponse']] as const) {
        const d = f?.[k]; const num = d?.enabled ? dialable(String(d.destination ?? '')) : '';
        if (!num || num.length < 4 || users.some((y) => y.lines?.[0]?.extensions?.[0]?.exten === num)) continue;
        const ok = bestMatch(all.filter((p) => p.o.enabled !== false && (p.o.trunks ?? []).length), num);
        steps.push(ok ? { s: 'ok', l: `Renvoi ${l} de ${full(u)} vers ${num}`, d: `Sort par « ${ok.o.name} »` } : { s: 'bad', l: `Renvoi ${l} de ${full(u)} vers ${num} : n’aboutira pas`, d: 'Aucune sortie active avec trunk ne connaît ce numéro' });
      }
      for (const k of ['noanswer_destination', 'busy_destination', 'congestion_destination', 'fail_destination']) {
        if (fb?.[k]?.type === 'outcall') { steps.push({ s: 'bad', l: `Renvoi de ${full(u)} vers ${fb[k].exten} en mode « sortie »`, d: 'Wazo prend l’identifiant de la sortie pour celui d’un motif : l’appel part mal. « Réparer » le corrige.' }); fixable = true; }
      }
    }
    const bad = steps.filter((s) => s.s === 'bad').length;
    await this.audit.log({ actorId: user.id, actorName: user.name, action: 'Raccordement testé', target: n, clientId: x.c.id, ip, after: { problemes: bad } });
    return { ok: bad === 0, steps, path, fixable };
  }
}
