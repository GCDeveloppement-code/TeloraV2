import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService, type Poste } from '../clients/clients.service';
import { DevicesService } from '../devices/devices.service';
import type { AuthUser } from '../auth/auth.types';
import { FILT_SOURCES, FILT_STRATEGIES, strategyKey } from './features.rules';
import { syncAllPickup } from './pickup-all';
import { deviceInfo } from '../devices/models.catalog';
import { applySlot, capacity, planSlot } from '../devices/line-slots';
import { num, stored } from '../settings/store';

// Écrans d'exploitation d'un client : postes à attribuer, touches, présence,
// lignes, filtrage, standard, interception, services, activité, sécurité et
// raccordement. Tout est lu en direct dans Wazo ; les rares actions agissent
// tout de suite (elles ne passent pas par le brouillon des services) et sont
// toutes tracées dans le journal.

type Ctx = { c: { id: string; wazoTenantUuid: string; meta: any; mainNumber: string | null }; t: string; user: AuthUser; ip: string };
const full = (u: any) => `${u?.firstname ?? ''} ${u?.lastname ?? ''}`.trim() || 'Sans nom';
const TZ = 'Europe/Paris';
const fmtFax = (s: string) => (/^\d{10}$/.test(s) ? s.replace(/(\d{2})(?=\d)/g, '$1 ') : s);
const hm = (d: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(d);
const dm = (d: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: '2-digit' }).format(d);
const mmss = (s: number) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(x).padStart(2, '0'); };
// Heure de Paris, quel que soit le fuseau du serveur.
const parts = (d: Date) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  .formatToParts(d).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)])) as Record<string, number>;
const hourOf = (d: Date) => parts(d).hour;
const day0 = () => { const n = new Date(); const p = parts(n); const off = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(n.getTime() / 1000) * 1000; return new Date(Date.UTC(p.year, p.month - 1, p.day) - off); };

// Libellés des codes de service Wazo (extensions/features).
export const FEAT: Record<string, string> = {
  pickup: 'Intercepter un appel', enablednd: 'Ne pas déranger', fwdunc: 'Renvoi immédiat', fwdbusy: 'Renvoi si occupé', fwdrna: 'Renvoi sans réponse',
  fwdundoall: 'Annuler tous les renvois', vmusermsg: 'Consulter sa messagerie', vmuserpurge: 'Vider sa messagerie', vmdelete: 'Supprimer les messages',
  enablevm: 'Activer la messagerie', incallfilter: 'Filtrage des appels entrants', callrecord: 'Enregistrer l’appel', paging: 'Interphone', directoryaccess: 'Annuaire',
  calluser: 'Appeler un collègue', callgroup: 'Appeler un groupe', callqueue: 'Appeler une file', callmeetme: 'Rejoindre une conférence', bsfilter: 'Filtrage d’appels',
  groupaddmember: 'Entrer dans un groupe', groupremovemember: 'Sortir d’un groupe', grouptogglemember: 'Entrer ou sortir d’un groupe', parkat: 'Garer un appel',
  queuepause: 'Pause dans une file', queueunpause: 'Reprendre dans une file', queuetogglepause: 'Pause ou reprise', agentstaticlogin: 'Connexion agent',
  agentstaticlogoff: 'Déconnexion agent', agentstaticlogtoggle: 'Connexion ou déconnexion agent', recsnd: 'Enregistrer un son', vmuserpurge_: 'Vider la messagerie',
  meetingjoin: 'Rejoindre une réunion', cctoggle: 'Alterner les appels',
};
const KEYT: Record<string, string> = {
  user: 'Supervision', group: 'Groupe', queue: 'File d’attente', conference: 'Conférence', paging: 'Interphone', service: 'Service', forward: 'Renvoi',
  transfer: 'Transfert', park_position: 'Place de parking', parking: 'Parking', bsfilter: 'Filtrage d’appels', custom: 'Numéro', groupmember: 'Entrée dans un groupe',
  agent: 'Agent', onlinerec: 'Enregistrement',
};
const PRES = [
  { k: 'ok', l: 'Disponible', rule: 'Les appels sonnent normalement', tc: 't-user' },
  { k: 'dnd', l: 'Ne pas déranger', rule: 'Rien ne sonne : messagerie ou renvoi', tc: 't-sec' },
  { k: 'fwd', l: 'Renvoi immédiat', rule: 'Tout part vers un autre numéro', tc: 't-route' },
  { k: 'cond', l: 'Renvoi conditionnel', rule: 'Si occupé ou sans réponse', tc: 't-ext' },
];
// Règles d'alerte calculées par Telora sur le journal d'appels (seuils réglables dans Admin).
const alertRules = () => [
  { k: 'intl', l: 'Appel vers l’international', test: (n: string) => /^(\+|00)(?!33)/.test(n) },
  { k: 'prem', l: 'Appel vers un numéro surtaxé', test: (n: string) => /^(\+33|0)8(9|1[0-9]|2[0-9])/.test(n.replace(/\s/g, '')) },
  { k: 'night', l: `Appel sortant la nuit (${num('alerts.nightStart')} h à ${num('alerts.nightEnd')} h)`, test: (_n: string, d: Date) => { const h = hourOf(d), a = num('alerts.nightStart'), b = num('alerts.nightEnd'); return a > b ? h >= a || h < b : h >= a && h < b; } },
  { k: 'long', l: num('alerts.longMinutes') === 60 ? 'Appel sortant de plus d’une heure' : `Appel sortant de plus de ${num('alerts.longMinutes')} min`, test: (_n: string, _d: Date, s: number) => s > num('alerts.longMinutes') * 60 },
];
// Alertes actives chez un client tant qu'il n'a pas choisi les siennes.
export const ALERT_KEYS: [string, string][] = [['intl', 'International'], ['prem', 'Surtaxés'], ['night', 'Nuit'], ['long', 'Appels longs']];
export const DEFAULT_ALERTS = ['intl', 'prem'];
export const AREAS = ['prov', 'keys', 'pres', 'lines', 'filt', 'sb', 'pick', 'conf', 'park', 'page', 'dir', 'fax', 'codes', 'live', 'cdr', 'rec', 'stats', 'perm', 'block', 'alerts', 'out'] as const;
export type Area = (typeof AREAS)[number];

@Injectable()
export class OpsService {
  private log = new Logger('Ops');
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService, private clients: ClientsService, private devices?: DevicesService) {}

  private async ctx(user: AuthUser, id: string, ip = ''): Promise<Ctx> {
    const c = (await this.clients.get(user, id)) as any;
    return { c, t: c.wazoTenantUuid, user, ip };
  }
  private items = async (path: string, t: string) => ((await this.wazo.get<{ items: any[] }>(path, t))?.items ?? []);
  // Les services temps réel (calld, call-logd, dird) peuvent manquer : l'écran le dit au lieu de planter.
  private soft = async <T>(p: Promise<T>, fallback: T, what: string): Promise<[T, string | null]> => {
    try { return [await p, null]; } catch (e) { this.log.warn(`${what} : ${(e as Error).message}`); return [fallback, `${what} indisponible pour le moment`]; }
  };
  private async trace(x: Ctx, action: string, target: string, fn: () => Promise<unknown>, before?: unknown, after?: unknown) {
    try { await fn(); await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.c.id, ip: x.ip, before, after }); }
    catch (e) { await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.c.id, ip: x.ip, ok: false, after: { erreur: (e as Error).message } }); throw e; }
  }
  private async postes(x: Ctx) { return this.clients.postes(x.user, x.c.id).catch(() => [] as Poste[]); }
  private byUuid(postes: Poste[]) { const m = new Map<string, Poste>(); for (const p of postes) if (p.userUuid && !m.has(p.userUuid)) m.set(p.userUuid, p); return m; }
  private person(u: any, P: Map<string, Poste>) { const p = P.get(u?.uuid); return { uuid: u?.uuid ?? null, who: full(u), ext: p?.ext ?? '', st: p?.st ?? 'none' }; }

  async read(user: AuthUser, id: string, area: Area) {
    const x = await this.ctx(user, id);
    switch (area) {
      case 'prov': return this.prov(x);
      case 'keys': return this.keys(x, null);
      case 'pres': return this.pres(x);
      case 'lines': return this.lines(x);
      case 'filt': return this.filt(x);
      case 'sb': return this.sb(x);
      case 'pick': return this.pick(x);
      case 'conf': return this.conf(x);
      case 'park': return this.park(x);
      case 'page': return this.page(x);
      case 'dir': return this.dir(x);
      case 'fax': return this.fax(x);
      case 'codes': return this.codes(x);
      case 'live': return this.live(x);
      case 'cdr': return this.cdr(x);
      case 'rec': return this.rec(x);
      case 'stats': return this.stats(x);
      case 'perm': return this.perm(x);
      case 'block': return this.block(x);
      case 'alerts': return this.alerts(x);
      case 'out': if (user.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC'); return this.out(x);
    }
  }

  // ===== Postes à attribuer =====
  private async prov(x: Ctx) {
    const [devs, lines, states] = await Promise.all([this.items('/confd/1.1/devices', x.t), this.items('/confd/1.1/lines?recurse=false', x.t), this.wazo.endpointStates()]);
    const lineOfDev = new Map<string, any>();
    const count = new Map<string, number>();
    for (const l of lines) if (l.device_id) { if (!lineOfDev.has(l.device_id)) lineOfDev.set(l.device_id, l); count.set(l.device_id, (count.get(l.device_id) ?? 0) + 1); }
    const free = lines.filter((l) => !l.device_id).map((l) => ({ lineId: l.id, ext: l.extensions?.[0]?.exten ?? '', who: l.users?.[0] ? full(l.users[0]) : 'Ligne libre' }))
      .sort((a, b) => a.ext.localeCompare(b.ext, 'fr', { numeric: true }));
    // Une borne DECT reste à attribuer tant qu'il lui reste des comptes libres.
    const dv = (d: any, src: 'client' | 'reseau') => ({ id: d.id, mac: d.mac ?? 'Adresse inconnue', model: `${d.vendor ?? ''} ${d.model ?? ''}`.trim() || d.description || 'Modèle inconnu', ip: d.ip ?? 'IP inconnue', src,
      borne: deviceInfo(d).role === 'borne', used: count.get(d.id) ?? 0, max: capacity(d) });
    const detected = devs.filter((d) => { const n = count.get(d.id) ?? 0; return n === 0 || (deviceInfo(d).role === 'borne' && n < capacity(d)); }).map((d) => dv(d, 'client'));
    // Les postes « sans client » sont visibles de tous les clients : seuls GC les voient,
    // un partenaire ne doit jamais découvrir le matériel d'un autre.
    let netErr: string | null = null;
    if (x.user.kind === 'GC') {
      const [un, e] = await this.soft(this.items('/confd/1.1/devices/unallocated', x.t), [] as any[], 'La liste des postes détectés');
      netErr = e; for (const d of un) detected.push(dv(d, 'reseau'));
    }
    const running = devs.filter((d) => lineOfDev.has(d.id)).map((d) => {
      const l = lineOfDev.get(d.id); const reg = l.endpoint_sip ? states.get(l.endpoint_sip.name) : undefined;
      // Étape en cours : 3 = Wazo envoie la configuration, 4 = en attente d'enregistrement.
      const step = d.status !== 'configured' ? 3 : !reg || reg === 'Unavailable' ? 4 : 5;
      // Préparé mais jamais présenté au serveur : Wazo n'a encore rien pu lui envoyer.
      const waiting = !d.ip && !d.vendor && !d.model;
      return { id: d.id, who: l.users?.[0] ? full(l.users[0]) : `Ligne ${l.extensions?.[0]?.exten ?? ''}`, mac: d.mac ?? '', model: `${d.vendor ?? ''} ${d.model ?? ''}`.trim() || d.description || '', step: waiting ? 2 : step, waiting };
    }).filter((r) => r.step === 3);
    return { detected, free, running, netErr };
  }

  async assign(user: AuthUser, id: string, deviceId: string, lineId: number, ip: string) {
    const x = await this.ctx(user, id, ip);
    const line = await this.wazo.get<any>(`/confd/1.1/lines/${lineId}`, x.t); // 404 si la ligne n'est pas à ce client
    if (line.device_id) throw new BadRequestException('Cette ligne a déjà un poste');
    const mine = (await this.items('/confd/1.1/devices', x.t)).find((d) => d.id === deviceId);
    let dev = mine;
    if (!dev) {
      if (user.kind !== 'GC') throw new NotFoundException();
      dev = (await this.items('/confd/1.1/devices/unallocated', x.t)).find((d) => d.id === deviceId);
      if (!dev) throw new NotFoundException('Poste introuvable');
    }
    // Position de la ligne sur l'équipement : 1 pour un poste, le premier compte libre d'une borne.
    const all = mine ? await this.items('/confd/1.1/lines?recurse=false', x.t) : [];
    const first = !all.some((l) => l.device_id === deviceId);
    const pos = await planSlot(this.wazo, x.t, dev, lineId, all);
    const borne = deviceInfo(dev).role === 'borne';
    const who = line.users?.[0] ? full(line.users[0]) : `ligne ${line.extensions?.[0]?.exten ?? lineId}`;
    // Avant l'attribution : le poste est-il encore sur le compte d'attente partagé ?
    const waiting = this.devices ? await this.devices.autoprovState(deviceId).catch(() => null) : null;
    await this.trace(x, 'Poste attribué', `${deviceId} à ${who}${borne ? ` (compte ${pos} de la borne)` : ''}`, async () => {
      if (!mine) await this.wazo.put(`/confd/1.1/devices/unallocated/${encodeURIComponent(deviceId)}`, undefined, x.t);
      await applySlot(this.wazo, x.t, line, deviceId, pos);
      // Identifiants d'administration propres au poste à sa première ligne, puis renvoi immédiat
      // de sa configuration. Une borne qui reçoit une ligne de plus garde son mot de passe.
      if (this.devices && first) await this.devices.secure(user, id, deviceId, ip, true, true).catch((e) => this.log.warn(`Mot de passe du poste non posé : ${(e as Error).message}`));
      else await this.wazo.get(`/confd/1.1/devices/${encodeURIComponent(deviceId)}/synchronize`, x.t).catch(() => undefined);
      // Le poste reçoit sa ligne tout de suite, sans qu'on ait à le toucher.
      if (this.devices && waiting) await this.devices.wakeAutoprov(waiting).catch(() => 0);
    });
    return { ok: true };
  }

  // ===== Touches de fonction =====
  async keys(x: Ctx, uuid: string | null) {
    const [users, postes] = await Promise.all([this.items('/confd/1.1/users?recurse=false', x.t), this.postes(x)]);
    const P = this.byUuid(postes);
    const withLine = users.filter((u) => P.has(u.uuid)).sort((a, b) => P.get(a.uuid)!.ext.localeCompare(P.get(b.uuid)!.ext, 'fr', { numeric: true }));
    const pick = (uuid && withLine.find((u) => u.uuid === uuid)) || withLine[0];
    const choices = withLine.map((u) => ({ uuid: u.uuid, who: full(u), ext: P.get(u.uuid)!.ext }));
    if (!pick) return { choices, sel: null, keys: [] };
    const uuidOfId = new Map(users.map((u) => [u.id, u.uuid]));
    const r = await this.wazo.get<any>(`/confd/1.1/users/${pick.uuid}/funckeys`, x.t);
    const keys = Object.entries(r?.keys ?? {}).map(([pos, k]: [string, any]) => {
      const d = k.destination ?? {}; const target = d.type === 'user' ? uuidOfId.get(d.user_id) : null;
      const who = k.label || (d.type === 'user' ? full(d.user) : d.exten || d.service || d.forward || d.name || KEYT[d.type] || d.type);
      return { pos: Number(pos), type: KEYT[d.type] ?? d.type, who, st: target ? P.get(target)?.st ?? 'none' : 'none', self: target === pick.uuid, blf: !!k.blf, user: d.type === 'user' };
    }).sort((a, b) => a.pos - b.pos);
    const p = P.get(pick.uuid)!;
    return { choices, sel: { uuid: pick.uuid, who: full(pick), ext: p.ext, model: p.model || 'Sans poste' }, keys };
  }
  async keysFor(user: AuthUser, id: string, uuid: string) { return this.keys(await this.ctx(user, id), uuid); }

  // Touches de supervision automatiques : un collègue par touche, jamais le poste lui-même.
  async autoBlf(user: AuthUser, id: string, uuid: string, ip: string) {
    const x = await this.ctx(user, id, ip);
    const [users, postes] = await Promise.all([this.items('/confd/1.1/users?recurse=false', x.t), this.postes(x)]);
    const me = users.find((u) => u.uuid === uuid); if (!me) throw new NotFoundException();
    const P = this.byUuid(postes);
    const cur = (await this.wazo.get<any>(`/confd/1.1/users/${uuid}/funckeys`, x.t))?.keys ?? {};
    const used = new Set<number>(); const have = new Set<number>(); const selfPos: number[] = [];
    for (const [pos, k] of Object.entries<any>(cur)) {
      const d = k.destination ?? {};
      if (d.type === 'user' && d.user_id === me.id) selfPos.push(Number(pos)); else { used.add(Number(pos)); if (d.type === 'user') have.add(d.user_id); }
    }
    const todo = users.filter((u) => u.uuid !== uuid && P.has(u.uuid) && !have.has(u.id))
      .sort((a, b) => P.get(a.uuid)!.ext.localeCompare(P.get(b.uuid)!.ext, 'fr', { numeric: true }));
    const MAX = 24; const added: string[] = [];
    await this.trace(x, 'Touches de supervision générées', full(me), async () => {
      for (const pos of selfPos) await this.wazo.call('DELETE', `/confd/1.1/users/${uuid}/funckeys/${pos}`, { tenant: x.t });
      let pos = 1;
      for (const u of todo) {
        while (used.has(pos)) pos++;
        if (pos > MAX) break;
        await this.wazo.put(`/confd/1.1/users/${uuid}/funckeys/${pos}`, { blf: true, label: full(u), destination: { type: 'user', user_id: u.id } }, x.t);
        used.add(pos); added.push(full(u));
      }
    }, undefined, { ajoutees: added, retireesVersLuiMeme: selfPos.length });
    return this.keys(x, uuid);
  }

  // ===== Présence et renvois =====
  private async pres(x: Ctx) {
    const users = await this.items('/confd/1.1/users?recurse=false', x.t);
    const rows = await Promise.all(users.map(async (u) => {
      const [sv, fw] = await Promise.all([this.wazo.get<any>(`/confd/1.1/users/${u.uuid}/services`, x.t).catch(() => null), this.wazo.get<any>(`/confd/1.1/users/${u.uuid}/forwards`, x.t).catch(() => null)]);
      const dnd = !!sv?.dnd?.enabled, unc = fw?.unconditional, busy = fw?.busy, rna = fw?.noanswer;
      const k = dnd ? 'dnd' : unc?.enabled ? 'fwd' : busy?.enabled || rna?.enabled ? 'cond' : 'ok';
      const to = k === 'fwd' ? unc.destination : k === 'cond' ? (busy?.enabled ? busy.destination : rna.destination) : '';
      return { uuid: u.uuid, who: full(u), k, to: to ?? '', dnd };
    }));
    return { cols: PRES.map((p) => ({ ...p, users: rows.filter((r) => r.k === p.k).sort((a, b) => a.who.localeCompare(b.who, 'fr')) })) };
  }
  async setDnd(user: AuthUser, id: string, uuid: string, enabled: boolean, ip: string) {
    const x = await this.ctx(user, id, ip);
    const u = await this.wazo.get<any>(`/confd/1.1/users/${uuid}`, x.t);
    await this.trace(x, enabled ? 'Ne pas déranger activé' : 'Ne pas déranger retiré', full(u), () => this.wazo.put(`/confd/1.1/users/${uuid}/services/dnd`, { enabled }, x.t));
    return this.pres(x);
  }

  // ===== Lignes SIP (jamais de mot de passe renvoyé) =====
  private async lines(x: Ctx) {
    const [lines, postes] = await Promise.all([this.items('/confd/1.1/lines?recurse=false', x.t), this.postes(x)]);
    const byLine = new Map(postes.map((p) => [p.lineId, p]));
    return { lines: await Promise.all(lines.map(async (l) => {
      let codec = 'Codecs par défaut';
      if (l.endpoint_sip?.uuid) {
        const ep = await this.wazo.get<any>(`/confd/1.1/endpoints/sip/${l.endpoint_sip.uuid}`, x.t).catch(() => null);
        const allow = (ep?.endpoint_section_options ?? []).find((o: any) => o[0] === 'allow')?.[1];
        if (allow) codec = String(allow).replace(/!all,?/g, '').split(',').filter(Boolean).join(', ');
      }
      const p = byLine.get(l.id);
      return { lineId: l.id, who: l.users?.[0] ? full(l.users[0]) : 'Ligne libre', ext: l.extensions?.[0]?.exten ?? '', ctx: l.context ?? '', codec, sip: l.endpoint_sip?.name ?? '', model: p?.model || 'Sans poste', st: p?.st ?? 'none' };
    })).then((r) => r.sort((a, b) => a.ext.localeCompare(b.ext, 'fr', { numeric: true }))) };
  }

  // ===== Filtrage d'appels =====
  // wazo-confd renvoie recipients et surrogates sous la forme { users: [...] } ;
  // une simple liste est aussi acceptée (anciennes versions, données de test).
  private async filt(x: Ctx) {
    const [list, postes] = await Promise.all([this.items('/confd/1.1/callfilters', x.t), this.postes(x)]);
    const P = this.byUuid(postes);
    const users = (v: any): any[] => (Array.isArray(v) ? v : Array.isArray(v?.users) ? v.users : []);
    return { filters: list.map((f) => ({ id: f.id, name: f.name, enabled: f.enabled !== false, strategy: FILT_STRATEGIES[strategyKey(f.strategy)] ?? f.strategy, source: FILT_SOURCES[f.source ?? 'all'] ?? '', timeout: f.surrogates_timeout ?? null,
      boss: users(f.recipients).map((u: any) => this.person(u, P)), secr: users(f.surrogates).map((u: any) => this.person(u, P)) })) };
  }

  // ===== Standard =====
  private async sb(x: Ctx) {
    const [list, postes] = await Promise.all([this.items('/confd/1.1/switchboards', x.t), this.postes(x)]);
    const P = this.byUuid(postes); let err: string | null = null;
    const boards = await Promise.all(list.map(async (b) => {
      const [q, e1] = await this.soft(this.items(`/calld/1.0/switchboards/${b.uuid}/calls/queued`, x.t), [], 'Le suivi des appels du standard');
      const [h] = await this.soft(this.items(`/calld/1.0/switchboards/${b.uuid}/calls/held`, x.t), [], 'Le suivi des appels du standard');
      err = err ?? e1;
      return { uuid: b.uuid, name: b.name, num: b.extensions?.[0]?.exten ?? '', wait: e1 ? null : q.length, held: e1 ? null : h.length, ops: (b.members?.users ?? b.user_members ?? []).map((u: any) => this.person(u, P)) };
    }));
    return { boards, err };
  }

  // ===== Interception =====
  private async pick(x: Ctx) {
    // Le groupe « Tous » est créé et tenu à jour tout seul (jamais bloquant pour l'écran).
    let autoId: number | null = null; let err: string | null = null;
    try { autoId = await syncAllPickup(this.wazo, x.t); } catch (e) { err = `Le groupe « Tous » n’a pas pu être mis à jour : ${(e as Error).message}`; this.log.warn(err); }
    const [list, postes, feats] = await Promise.all([this.items('/confd/1.1/callpickups', x.t), this.postes(x), this.items('/confd/1.1/extensions/features', x.t).catch(() => [])]);
    const P = this.byUuid(postes); const code = feats.find((f: any) => f.feature === 'pickup')?.exten?.replace(/^_/, '').replace(/\.$/, '') || '*8';
    return { code, err, pickups: list.map((p) => ({ id: p.id, name: p.name, enabled: p.enabled !== false, auto: autoId !== null && p.id === autoId,
      who: [...(p.interceptors?.users ?? []).map((u: any) => this.person(u, P)), ...(p.interceptors?.groups ?? []).map((g: any) => ({ who: `Groupe ${g.label ?? g.name}`, ext: '', st: 'none', uuid: null }))],
      targets: [...(p.targets?.users ?? []).map((u: any) => this.person(u, P)), ...(p.targets?.groups ?? []).map((g: any) => ({ who: `Groupe ${g.label ?? g.name}`, ext: '', st: 'none', uuid: null }))] })) };
  }

  // ===== Conférences (les codes d'accès ne sont jamais affichés) =====
  private async conf(x: Ctx) {
    const list = await this.items('/confd/1.1/conferences', x.t); let err: string | null = null;
    const rooms = await Promise.all(list.map(async (c) => {
      const [parts, e] = await this.soft(this.items(`/calld/1.0/conferences/${c.id}/participants`, x.t), [], 'La liste des participants');
      err = err ?? e;
      return { id: c.id, name: c.name || `Salle ${c.id}`, num: c.extensions?.[0]?.exten ?? '', pin: c.pin ? 'Protégée par un code' : 'Sans code d’accès', max: c.max_users || null,
        now: parts.map((p: any) => ({ who: p.caller_id_name || p.caller_id_number || 'Participant', num: p.caller_id_number ?? '' })) };
    }));
    return { rooms, err };
  }

  // ===== Parking =====
  private async park(x: Ctx) {
    const list = await this.items('/confd/1.1/parkinglots', x.t); let err: string | null = null;
    const lots = await Promise.all(list.map(async (p) => {
      const [live, e] = await this.soft(this.wazo.get<any>(`/calld/1.0/parkings/${p.id}`, x.t), null as any, 'Le suivi des appels garés');
      err = err ?? e;
      const calls = new Map<string, any>((live?.calls ?? []).map((c: any) => [String(c.slot), c]));
      const a = Number(p.slots_start), b = Number(p.slots_end); const slots: any[] = [];
      if (Number.isFinite(a) && Number.isFinite(b)) for (let n = a; n <= Math.min(b, a + 39); n++) {
        const c = calls.get(String(n));
        slots.push({ n: String(n), busy: !!c, caller: c ? c.caller_id_name || c.caller_id_num || 'Appelant' : '', by: c?.parker_caller_id_name ?? '', since: c?.parked_at ? hm(new Date(c.parked_at)) : '' });
      }
      return { id: p.id, name: p.name || 'Parking', num: p.extensions?.[0]?.exten ?? '', timeout: p.timeout ?? null, slots };
    }));
    return { lots, err };
  }

  // ===== Interphone =====
  private async page(x: Ctx) {
    const [list, postes] = await Promise.all([this.items('/confd/1.1/pagings', x.t), this.postes(x)]);
    const P = this.byUuid(postes);
    return { pagings: list.map((p) => ({ id: p.id, name: p.name || `Interphone ${p.number}`, num: p.number ?? '', duplex: !!p.duplex, enabled: p.enabled !== false,
      from: (p.callers?.users ?? []).map((u: any) => this.person(u, P)), to: (p.members?.users ?? []).map((u: any) => this.person(u, P)) })) };
  }

  // ===== Annuaire =====
  private async dir(x: Ctx) {
    const users = await this.items('/confd/1.1/users?recurse=false', x.t);
    const [books, err] = await this.soft(this.items('/dird/0.1/phonebooks', x.t), [] as any[], 'Les annuaires partagés');
    const sources = [{ n: 'Collaborateurs', c: users.length, t: 't-user' }];
    for (const b of books) {
      const [r] = await this.soft(this.wazo.get<any>(`/dird/0.1/phonebooks/${b.uuid}/contacts?limit=1`, x.t), null as any, 'Un annuaire');
      sources.push({ n: b.name, c: r?.total ?? r?.filtered ?? null, t: 't-ext' });
    }
    return { sources, err };
  }

  // ===== Fax : numéros dont la destination est « fax vers e-mail » =====
  private async fax(x: Ctx) {
    const incalls = await this.items('/confd/1.1/incalls', x.t);
    return { lines: incalls.filter((i) => i.destination?.type === 'application' && i.destination?.application === 'fax_to_mail')
      .map((i) => ({ id: i.id, num: fmtFax(i.extensions?.[0]?.exten ?? ''), to: i.destination.email ?? '' })) };
  }

  // ===== Codes de service =====
  private async codes(x: Ctx) {
    const f = await this.items('/confd/1.1/extensions/features', x.t);
    return { codes: f.filter((c) => c.enabled !== false && FEAT[c.feature]).map((c) => ({ c: String(c.exten).replace(/^_/, '').replace(/[XNZ.]+$/, '…'), l: FEAT[c.feature] }))
      .sort((a, b) => a.c.localeCompare(b.c, 'fr', { numeric: true })) };
  }

  // ===== En direct =====
  private async live(x: Ctx) {
    const [calls, err] = await this.soft(this.items('/calld/1.0/calls?recurse=false', x.t), [] as any[], 'Le suivi en direct');
    const seen = new Set<string>(); const out: any[] = [];
    for (const c of calls) {
      if (seen.has(c.call_id)) continue;
      seen.add(c.call_id); for (const id of Object.keys(c.talking_to ?? {})) seen.add(id);
      const dir = c.direction === 'inbound' ? 'Entrant' : c.direction === 'outbound' ? 'Sortant' : c.direction === 'internal' ? 'Interne' : c.is_caller ? 'Émis' : 'Reçu';
      const since = c.creation_time ? (Date.now() - new Date(c.creation_time).getTime()) / 1000 : 0;
      out.push({ id: c.call_id, dir, a: c.caller_id_name || c.caller_id_number || 'Inconnu', to: c.peer_caller_id_name || c.peer_caller_id_number || 'En attente', ringing: c.status !== 'Up', d: mmss(since) });
    }
    return { calls: out, err };
  }

  // ===== Journal d'appels =====
  private async cdrRaw(x: Ctx, q: string) { return this.items(`/call-logd/1.0/cdr?recurse=false&order=start&direction=desc&${q}`, x.t); }
  private mapCdr(c: any) {
    const d = new Date(c.start); const s = Number(c.duration ?? 0);
    const dir = c.call_direction === 'inbound' ? 'in' : c.call_direction === 'outbound' ? 'out' : 'int';
    const miss = !c.answered;
    const num = dir === 'in' ? c.source_extension || c.source_name : c.requested_extension || c.destination_extension;
    const local = dir === 'in' ? { who: c.destination_name || '', ext: c.destination_extension || '' } : { who: c.source_name || '', ext: c.source_extension || '' };
    return { id: c.id, t: (d >= day0() ? '' : dm(d) + ' ') + hm(d), dir, miss, num: num || 'Masqué', lbl: miss ? 'Manqué' : dir === 'in' ? 'Entrant' : dir === 'out' ? 'Sortant' : 'Interne', who: local.who, ext: local.ext, s, dur: mmss(s), recs: (c.recordings ?? []).map((r: any) => r.uuid), start: d };
  }
  private async cdr(x: Ctx) {
    const [rows, err] = await this.soft(this.cdrRaw(x, 'limit=100'), [] as any[], 'Le journal d’appels');
    const list = rows.map((c) => this.mapCdr(c)); const max = Math.max(1, ...list.map((c) => c.s));
    return { calls: list.map(({ start, ...c }) => ({ ...c, pct: Math.round((c.s / max) * 100) })), err };
  }

  // ===== Rapports du jour =====
  private async stats(x: Ctx) {
    const [rows, err] = await this.soft(this.cdrRaw(x, `limit=1000&from=${encodeURIComponent(day0().toISOString())}`), [] as any[], 'Les statistiques');
    const list = rows.map((c) => this.mapCdr(c)); const ext = list.filter((c) => c.dir !== 'int');
    const inb = ext.filter((c) => c.dir === 'in'); const ok = inb.filter((c) => !c.miss);
    const bars = Array.from({ length: 12 }, (_, i) => ({ h: `${8 + i} h`, n: 0 }));
    for (const c of ext) { const h = hourOf(c.start) - 8; if (h >= 0 && h < 12) bars[h].n++; }
    const top = new Map<string, number>(); for (const c of ok) if (c.who) top.set(c.who, (top.get(c.who) ?? 0) + 1);
    const tops = [...top.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6); const tmax = Math.max(1, ...tops.map((t) => t[1]));
    const bmax = Math.max(1, ...bars.map((b) => b.n)); const nowH = hourOf(new Date());
    const answered = ext.filter((c) => !c.miss);
    return { total: ext.length, rate: inb.length ? `${Math.round((ok.length / inb.length) * 100)} %` : 'aucun', missed: inb.length - ok.length,
      avg: answered.length ? mmss(answered.reduce((s, c) => s + c.s, 0) / answered.length) : '0:00',
      bars: bars.map((b, i) => ({ ...b, pct: Math.round((b.n / bmax) * 100), cls: 8 + i === nowH ? 'cur' : '' })), top: tops.map(([who, n]) => ({ who, n, pct: Math.round((n / tmax) * 100) })), err };
  }

  // ===== Enregistrements =====
  // Règle GC : pas d'enregistrement sans message d'information chargé avant.
  private async rec(x: Ctx) {
    const [users, ann, sounds] = await Promise.all([this.items('/confd/1.1/users?recurse=false', x.t), this.wazo.get<any>('/confd/1.1/recordings/announcements', x.t).catch(() => null), this.soundChoices(x)]);
    const st = (f: string) => { const n = users.filter((u) => u[f]).length; return n === 0 ? 'off' : n === users.length ? 'on' : 'part'; };
    const [rows, err] = await this.soft(this.cdrRaw(x, 'limit=200&recorded=true'), [] as any[], 'La liste des enregistrements');
    const list = rows.map((c) => this.mapCdr(c)).filter((c) => c.recs.length).slice(0, 30).map(({ start, ...c }) => c);
    const cur = ann?.recording_start ?? null;
    return { announce: cur ? sounds.find((s) => s.path === cur)?.name ?? 'Message chargé' : null, sounds: sounds.map((s) => ({ id: s.id, name: s.name })),
      rules: [{ k: 'in', l: 'Appels entrants de l’extérieur', st: st('call_record_incoming_external_enabled') }, { k: 'out', l: 'Appels sortants vers l’extérieur', st: st('call_record_outgoing_external_enabled') }],
      list, err };
  }
  private async soundChoices(x: Ctx) {
    const cats = await this.wazo.get<any>('/confd/1.1/sounds', x.t).then((r) => r?.items ?? []).catch(() => []);
    const out: { id: string; name: string; path: string }[] = [];
    for (const cat of cats) for (const f of cat.files ?? []) { const path = String(f.formats?.[0]?.path ?? '').replace(/\.[a-z0-9]+$/i, ''); if (path) out.push({ id: `${cat.name}/${f.name}`, name: String(f.name).replace(/\.[a-z0-9]+$/i, ''), path }); }
    return out;
  }
  async setAnnounce(user: AuthUser, id: string, soundId: string, ip: string) {
    const x = await this.ctx(user, id, ip);
    const s = (await this.soundChoices(x)).find((v) => v.id === soundId); if (!s) throw new BadRequestException('Son introuvable');
    await this.trace(x, 'Message d’information des enregistrements', s.name, () => this.wazo.put('/confd/1.1/recordings/announcements', { recording_start: s.path }, x.t));
    return this.rec(x);
  }
  async setRecRule(user: AuthUser, id: string, k: 'in' | 'out', enabled: boolean, ip: string) {
    const x = await this.ctx(user, id, ip);
    if (enabled) {
      const ann = await this.wazo.get<any>('/confd/1.1/recordings/announcements', x.t).catch(() => null);
      if (!ann?.recording_start) throw new BadRequestException('Charge d’abord le message d’information : on n’enregistre jamais un appel sans prévenir.');
    }
    const field = k === 'in' ? 'call_record_incoming_external_enabled' : 'call_record_outgoing_external_enabled';
    const users = await this.items('/confd/1.1/users?recurse=false', x.t);
    await this.trace(x, `Enregistrement des appels ${k === 'in' ? 'entrants' : 'sortants'} ${enabled ? 'activé' : 'coupé'}`, `${users.length} utilisateurs`, async () => {
      for (const u of users) if (!!u[field] !== enabled) await this.wazo.put(`/confd/1.1/users/${u.uuid}`, { [field]: enabled }, x.t);
    });
    return this.rec(x);
  }
  async recording(user: AuthUser, id: string, cdrId: number, recUuid: string, ip: string) {
    const x = await this.ctx(user, id, ip);
    // Le CDR est relu avec l'en-tête du client : un enregistrement d'un autre client donne 404.
    const c = await this.wazo.get<any>(`/call-logd/1.0/cdr/${cdrId}`, x.t);
    if (!(c?.recordings ?? []).some((r: any) => r.uuid === recUuid)) throw new NotFoundException();
    const f = await this.wazo.download(`/call-logd/1.0/cdr/${cdrId}/recordings/${recUuid}/media`, x.t);
    await this.audit.log({ actorId: user.id, actorName: user.name, action: 'Enregistrement écouté', target: `${c.source_extension ?? ''} vers ${c.destination_extension ?? ''}`, clientId: x.c.id, ip });
    return f;
  }

  // ===== Droits d'appel =====
  private async perm(x: Ctx) {
    const list = await this.items('/confd/1.1/callpermissions', x.t);
    return { rules: list.map((p) => ({ id: p.id, name: p.name, on: p.enabled !== false, mode: p.mode === 'allow' ? 'Autorise' : 'Bloque', m: (p.extensions ?? []).slice(0, 4).join(', ') + ((p.extensions ?? []).length > 4 ? '…' : ''),
      who: [(p.users ?? []).length ? `${p.users.length} personne(s)` : '', (p.groups ?? []).length ? `${p.groups.length} groupe(s)` : '', (p.outcalls ?? []).length ? `${p.outcalls.length} sortie(s)` : ''].filter(Boolean).join(', ') || 'Personne pour l’instant' })) };
  }
  async setPerm(user: AuthUser, id: string, permId: number, enabled: boolean, ip: string) {
    const x = await this.ctx(user, id, ip);
    const p = await this.wazo.get<any>(`/confd/1.1/callpermissions/${permId}`, x.t);
    await this.trace(x, enabled ? 'Droit d’appel activé' : 'Droit d’appel désactivé', p.name, () => this.wazo.put(`/confd/1.1/callpermissions/${permId}`, { enabled }, x.t), { enabled: p.enabled }, { enabled });
    return this.perm(x);
  }

  // ===== Liste noire : Wazo ne la laisse modifier que par chaque utilisateur =====
  private async block(x: Ctx) {
    const [list, err] = await this.soft(this.items('/confd/1.1/users/blocklist/numbers', x.t), [] as any[], 'La liste noire');
    const byNum = new Map<string, { n: string; l: string; who: string[] }>();
    for (const b of list) { const e = byNum.get(b.number) ?? { n: b.number, l: b.label ?? '', who: [] as string[] }; e.who.push(`${b.user_firstname ?? ''} ${b.user_lastname ?? ''}`.trim()); byNum.set(b.number, e); }
    return { numbers: [...byNum.values()].map((b) => ({ n: b.n, l: [b.l, `bloqué par ${b.who.join(', ')}`].filter(Boolean).join(' · ') })), err };
  }

  // ===== Alertes (règles gardées par Telora, détection sur le journal d'appels) =====
  private alertRules(x: Ctx): Record<string, boolean> { const m = (x.c.meta ?? {}) as any; const def = stored<string[]>('alerts.on') ?? DEFAULT_ALERTS; return { ...Object.fromEntries(ALERT_KEYS.map(([k]) => [k, def.includes(k)])), ...(m.alerts ?? {}) }; }
  private async alerts(x: Ctx) {
    const on = this.alertRules(x);
    const since = new Date(Date.now() - 7 * 86400_000);
    const [rows, err] = await this.soft(this.cdrRaw(x, `limit=500&call_direction=outbound&from=${encodeURIComponent(since.toISOString())}`), [] as any[], 'L’analyse du journal d’appels');
    const recent: any[] = [];
    for (const c of rows) {
      const d = new Date(c.start), n = String(c.requested_extension || c.destination_extension || ''), s = Number(c.duration ?? 0);
      for (const r of alertRules()) if (on[r.k] && r.test(n, d, s)) recent.push({ l: `${r.l} : ${n}`, t: `${dm(d)} ${hm(d)}`, who: c.source_name || c.source_extension || '' });
    }
    return { rules: alertRules().map((r) => ({ k: r.k, l: r.l, on: !!on[r.k] })), recent: recent.slice(0, 30), err };
  }
  async setAlert(user: AuthUser, id: string, k: string, enabled: boolean, ip: string) {
    const x = await this.ctx(user, id, ip);
    if (!alertRules().some((r) => r.k === k)) throw new BadRequestException();
    const meta = { ...((x.c.meta ?? {}) as any) }; meta.alerts = { ...(meta.alerts ?? {}), [k]: enabled };
    await this.trace(x, enabled ? 'Alerte activée' : 'Alerte désactivée', alertRules().find((r) => r.k === k)!.l, () => this.prisma.client.update({ where: { id: x.c.id }, data: { meta } as any }));
    x.c.meta = meta;
    return this.alerts(x);
  }

  // ===== Raccordement (GC seulement) =====
  private async out(x: Ctx) {
    const [outcalls, trunks] = await Promise.all([this.items('/confd/1.1/outcalls', x.t), this.items('/confd/1.1/trunks', x.t)]);
    const tname = (t: any) => t?.endpoint_sip?.label || t?.endpoint_sip?.name || t?.endpoint_custom?.interface || `Trunk ${t?.id}`;
    return {
      routes: outcalls.map((o) => ({ id: o.id, name: o.label || o.name || `Sortie ${o.id}`, enabled: o.enabled !== false,
        patterns: (o.extensions ?? []).map((e: any) => ({ p: e.extension?.exten ?? '', cid: e.caller_id || '' })), trunks: (o.trunks ?? []).map(tname) })),
      trunks: trunks.map((t) => ({ id: t.id, name: tname(t), ctx: t.context ?? '', used: (t.outcalls ?? []).length })),
      cid: x.c.mainNumber ?? '',
    };
  }
}
