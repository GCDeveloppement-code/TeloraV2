import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { alert, plain, post, ROOMS, webhook } from '../alerts/discord';
import type { AuthUser } from '../auth/auth.types';
import { open, seal } from '../common/secret-box';
import { catalog } from '../devices/phone-settings';
import { resetRpsTokens, rpsConfig, YealinkRps } from '../rps/yealink-rps.client';
import { WazoService } from '../wazo/wazo.service';
import { BUILTIN, NUM_LABEL, type Operator, SETTINGS, type SettingDef, settingOf } from './catalog';
import { forget, forgetAll, num, remember, stored } from './store';

export const gcOnly = (u: AuthUser) => { if (u.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC'); };
type Mark = { at: string; by: string; broken?: boolean };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Réglages généraux de Telora (page Admin) : lus en base au démarrage, gardés en mémoire
// (settings/store.ts), appliqués dès l'enregistrement et tous tracés dans le journal.
@Injectable()
export class AdminService implements OnModuleInit {
  private log = new Logger('Admin');
  private marks = new Map<string, Mark>();
  constructor(private prisma: PrismaService, private audit: AuditService, private auth: AuthService, private wazo: WazoService) {}

  async onModuleInit() { await this.load(); }
  async load() {
    forgetAll(); this.marks.clear();
    for (const r of await this.prisma.setting.findMany()) {
      if (r.key === 'codes.known') { remember(r.key, r.value); continue; }
      const d = settingOf(r.key); if (!d) continue;
      const mark: Mark = { at: r.updatedAt.toISOString(), by: r.updatedBy };
      // Une valeur illisible (clé de chiffrement changée, règle resserrée) ne bloque pas le démarrage :
      // la valeur d'origine reprend la main, et la page Admin le montre.
      try { remember(d.k, d.check(d.t === 'secret' ? open(String(r.value)) : r.value)); }
      catch (e) { mark.broken = true; this.log.warn(`Réglage ${d.k} ignoré : ${d.t === 'secret' ? 'secret illisible' : (e as Error).message}`); }
      this.marks.set(d.k, mark);
    }
  }

  private base = (d: SettingDef) => d.env?.() ?? d.def;
  private view(d: SettingDef) {
    const mark = this.marks.get(d.k); const v = stored(d.k); const secret = d.t === 'secret';
    const { check: _c, env: _e, def, ...pub } = d;
    return { ...pub, def: secret ? null : def, base: secret ? null : this.base(d), value: secret ? null : v ?? this.base(d), set: secret ? !!(v ?? this.base(d)) : undefined,
      source: v !== undefined ? 'admin' : d.env?.() !== undefined ? 'env' : 'def', at: mark?.at ?? null, by: mark?.by ?? null, broken: mark?.broken ?? false };
  }

  async read(u: AuthUser) {
    gcOnly(u);
    return { items: SETTINGS.map((d) => this.view(d)), numLabels: NUM_LABEL, builtin: BUILTIN, usage: await this.usage(), phones: catalog() };
  }

  // Opérateurs utilisés par les trunks des clients (rangés dans client.meta.racc.trunks).
  private async usage(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const c of await this.prisma.client.findMany({ select: { meta: true } }))
      for (const t of Object.values(((c.meta as any)?.racc?.trunks ?? {}) as Record<string, { model?: string }>)) if (t?.model) out[t.model] = (out[t.model] ?? 0) + 1;
    return out;
  }

  // Enregistre plusieurs réglages d'un coup (tout ou rien). null : retour à la valeur d'origine.
  // seen : date du dernier changement vue à l'écran, pour ne pas écraser le travail d'un collègue.
  async save(u: AuthUser, values: Record<string, unknown>, seen: Record<string, unknown>, code: string | undefined, ip: string) {
    gcOnly(u);
    const todo: { d: SettingDef; v: unknown }[] = [];
    for (const [k, raw] of Object.entries(values)) {
      const d = settingOf(k); if (!d) throw new BadRequestException('Réglage inconnu : recharge la page');
      const mark = this.marks.get(k);
      if (Object.hasOwn(seen, k) && (seen[k] ?? null) !== (mark?.at ?? null)) throw new ConflictException(`${d.l} : modifié entre-temps${mark ? ` par ${mark.by}` : ''}. Recharge la page.`);
      if (raw === null) { if (mark) todo.push({ d, v: null }); continue; }
      let v: unknown; try { v = d.check(raw); } catch (e) { throw new BadRequestException((e as Error).message); }
      if (!mark?.broken && same(v, stored(k) ?? this.base(d))) continue;
      todo.push({ d, v });
    }
    if (!todo.length) return this.read(u);
    const next = (k: 'alerts.nightStart' | 'alerts.nightEnd') => { const t = todo.find((x) => x.d.k === k); return t ? t.v ?? t.d.def : num(k); };
    if (next('alerts.nightStart') === next('alerts.nightEnd')) throw new BadRequestException('Nuit : le début et la fin doivent être différents');
    const ops = todo.find((x) => x.d.k === 'operators.models');
    if (ops) {
      const keep = new Set(((ops.v ?? ops.d.def) as Operator[]).map((o) => o.id));
      const lost = Object.entries(await this.usage()).find(([id]) => !keep.has(id));
      const now = (stored<Operator[]>('operators.models') ?? []).find((o) => o.id === lost?.[0]);
      if (lost && now) throw new BadRequestException(`${now.l} : utilisé par ${lost[1]} trunk${lost[1] > 1 ? 's' : ''}, il ne peut pas être supprimé`);
    }
    if (todo.some((x) => x.d.code)) {
      if (!code) throw new BadRequestException('Code de double authentification attendu');
      await this.auth.confirmCode(u, code, ip, 'réglage de liaison');
    }
    const at = new Date();
    await this.prisma.$transaction(todo.map(({ d, v }) => {
      if (v === null) return this.prisma.setting.deleteMany({ where: { key: d.k } });
      const data = { value: (d.t === 'secret' ? seal(String(v)) : v) as Prisma.InputJsonValue, updatedBy: u.name, updatedAt: at };
      return this.prisma.setting.upsert({ where: { key: d.k }, create: { key: d.k, ...data }, update: data });
    }) as Prisma.PrismaPromise<unknown>[]);
    // Lu avant d'appliquer : si quelqu'un retire ou remplace le salon, c'est l'ancien qui est prévenu.
    const url = webhook('security'); const links = todo.filter((x) => x.d.code).map((x) => x.d.l);
    if (url && links.length) void alert('security', 'LIAISONS', `${plain(links.join(', '), 200)} | modifié par ${plain(u.name)} | IP ${plain(ip, 45)}`, { url });
    for (const { d, v } of todo) {
      const before = stored(d.k) ?? this.base(d);
      if (v === null) { forget(d.k); this.marks.delete(d.k); } else { remember(d.k, v); this.marks.set(d.k, { at: at.toISOString(), by: u.name }); }
      const secret = d.t === 'secret'; // jamais la valeur d'un secret dans le journal
      await this.audit.log({ actorId: u.id, actorName: u.name, action: v === null ? 'Réglage général remis à l’origine' : 'Réglage général modifié', target: d.l, ip,
        before: secret ? undefined : { valeur: before }, after: secret ? { secret: v === null ? 'retiré' : 'remplacé' } : { valeur: stored(d.k) ?? this.base(d) } });
    }
    if (todo.some((x) => x.d.k.startsWith('rps.'))) resetRpsTokens();
    return this.read(u);
  }

  // Nouvelle clé Synapse : montrée une seule fois, à recopier dans Synapse.
  async newSynapseKey(u: AuthUser, code: string, ip: string) {
    const key = randomBytes(32).toString('hex');
    await this.save(u, { 'synapse.key': key }, {}, code, ip);
    return { key };
  }

  // Codes Wazo recopiés dans les touches natives des Yealink (voir funckeys.catalog.ts).
  async learnCodes(c: Record<string, string>) {
    const cur = stored<Record<string, string>>('codes.known') ?? {}; const next = { ...cur, ...c };
    if (same(cur, next)) return;
    await this.prisma.setting.upsert({ where: { key: 'codes.known' }, create: { key: 'codes.known', value: next, updatedBy: 'Telora' }, update: { value: next, updatedBy: 'Telora' } });
    remember('codes.known', next);
  }

  async test(u: AuthUser, what: 'rps' | 'synapse' | 'discord') {
    gcOnly(u);
    if (what === 'discord') {
      const set = ROOMS.filter(([r]) => webhook(r)); if (!set.length) return { ok: false, msg: 'Aucun salon renseigné' };
      const res = await Promise.all(set.map(async ([r, l]) => ({ l, err: await post(webhook(r)!, `[TEST] Salon ${l} relié à Telora, par ${plain(u.name)}`) })));
      const bad = res.filter((x) => x.err);
      return bad.length ? { ok: false, msg: bad.map((x) => `Salon ${x.l} : ${x.err}`).join(', ') } : { ok: true, msg: `Message envoyé : ${res.map((x) => x.l).join(', ')}` };
    }
    if (what === 'rps') {
      const cfg = rpsConfig(); if (!cfg) return { ok: false, msg: 'Domaine, identifiant et secret à renseigner' };
      return new YealinkRps(cfg).check().then(() => ({ ok: true, msg: 'Yealink accepte les clés' }), (e: Error) => ({ ok: false, msg: e.message }));
    }
    // Seule Synapse appelle Telora : le dernier appel accepté est la preuve que la clé est la bonne des deux côtés.
    const last = await this.prisma.auditLog.findFirst({ where: { actorName: { startsWith: 'Synapse' } }, orderBy: { at: 'desc' }, select: { at: true } });
    return last ? { ok: true, msg: 'Dernier appel de Synapse', at: last.at } : { ok: false, msg: 'Aucun appel de Synapse reçu pour l’instant' };
  }

  async state(u: AuthUser) {
    gcOnly(u);
    const soft = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: Error) => ({ ok: false as const, err: e.message }));
    const [wazo, db, clients, accounts] = await Promise.all([
      soft(this.wazo.get<{ wazo_version?: string }>('/confd/1.1/infos')), soft(this.prisma.$queryRaw<{ v: string; size: bigint }[]>`SELECT current_setting('server_version') AS v, pg_database_size(current_database()) AS size`),
      soft(this.prisma.client.count()), soft(this.prisma.user.count({ where: { active: true } })),
    ]);
    const has = (n: string) => ((process.env[n] ?? '').trim() ? 'Défini' : 'Absent');
    return {
      wazo: wazo.ok ? { ok: true, msg: wazo.v?.wazo_version ? `Version ${wazo.v.wazo_version}` : 'Joignable' } : { ok: false, msg: wazo.err },
      db: db.ok ? { ok: true, msg: `PostgreSQL ${db.v[0]?.v ?? ''}`.trim(), mo: Math.round(Number(db.v[0]?.size ?? 0) / 1048576) } : { ok: false, msg: 'Base injoignable' },
      clients: clients.ok ? clients.v : null, accounts: accounts.ok ? accounts.v : null, since: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      // Fixé au déploiement (.env du serveur) : montré, pas modifiable d'ici. Aucun secret n'est renvoyé.
      server: [
        { l: 'Adresse de Telora', k: 'APP_ORIGIN', v: process.env.APP_ORIGIN || 'Absent' }, { l: 'Adresse de Wazo', k: 'WAZO_URL', v: process.env.WAZO_URL || 'https://10.77.0.10' },
        { l: 'Compte de service Wazo', k: 'WAZO_USER', v: has('WAZO_USER') }, { l: 'Clé de chiffrement', k: 'TELORA_SECRET_KEY', v: has('TELORA_SECRET_KEY') }, { l: 'Suivi des postes', k: 'PROV_HIT_SECRET', v: has('PROV_HIT_SECRET') },
      ],
    };
  }
}
