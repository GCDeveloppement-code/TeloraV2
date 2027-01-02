import { fixedHolidays, weekOf } from './call-defaults';
import { Logger } from '@nestjs/common';
import type { WazoService } from '../wazo/wazo.service';
import type { Config, Dest, Grp, Hor, Ivr, Meta, Num, Queue, Snd, UserBase, Vm } from './config.types';
import { isTemp } from './config.types';
import { randomInt } from 'node:crypto';
import { claimExten, ensureRange, moveExten } from './wazo-ranges';
import { syncAllPickup } from '../ops/pickup-all';
import { applySlot, planSlot } from '../devices/line-slots';
import { type ClosureNow, ownExc, ownOpen, same, settlePeriods, wazoOnly, wazoPeriod, withoutAdded } from './periods';
import { CID_DEFAULT, cidLabel, normCidValue, normEmail, normMobile, readCid } from './user-fields';

// Ligne SIP complète : identifiants générés (sinon le poste ne peut pas
// s'enregistrer) et modèle « global » du client, qui porte les réglages NAT
// (postes derrière la box du client, Wazo sur internet).
const SIPA = 'abcdefghijkmnpqrstuvwxyz23456789';
const rnd = (n: number, a = SIPA) => Array.from({ length: n }, () => a[randomInt(a.length)]).join('');
const tplCache = new Map<string, string | null>();
export async function sipEndpoint(w: WazoService, t: string, label: string) {
  if (!tplCache.has(t)) {
    const g = (await w.get<any>('/confd/1.1/endpoints/sip/templates?search=global&recurse=false', t).catch(() => null))?.items?.find((x: any) => x.label === 'global');
    tplCache.set(t, g?.uuid ?? null);
  }
  const tpl = tplCache.get(t);
  // Asterisk reconnaît le poste par son identifiant : il doit être égal au nom de l'endpoint.
  const name = rnd(10);
  return {
    name, label: label.slice(0, 64),
    auth_section_options: [['username', name], ['password', rnd(20, SIPA + 'ABCDEFGHJKLMNPQRSTUVWXYZ')]],
    ...(tpl ? { templates: [{ uuid: tpl }] } : {}),
  };
}

// Passage entre le modèle Telora et l'API de configuration de Wazo (wazo-confd).
// Lecture : tout le tenant du client devient un objet Config.
// Écriture : un Config (le brouillon) est comparé à ce que Wazo contient et
// seules les différences sont envoyées, dans un ordre qui respecte les liens.

const log = new Logger('WazoConfig');
export const DIGITS = (s: string) => (s || '').replace(/\D/g, '');
export const fmtNum = (s: string) => { const d = DIGITS(s); return d.length === 10 ? d.replace(/(\d{2})(?=\d)/g, '$1 ') : s; };
const nameOf = (u: any) => `${u?.firstname ?? ''} ${u?.lastname ?? ''}`.trim();
const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (x: number) => (x >= 24 ? '23:59' : `${pad(Math.floor(x))}:${pad(Math.round((x % 1) * 60))}`);
const hnum = (s: string) => { const [h, m] = s.split(':').map(Number); return s === '23:59' ? 24 : h + m / 60; };

// Stratégies : nom Telora <-> valeur Wazo.
const GRP_STRAT: Record<string, string> = { all: 'all', rr: 'memorized_round_robin', seq: 'linear', rand: 'random', long: 'least_recent', few: 'fewest_calls' };
const Q_STRAT: Record<string, string> = { long: 'leastrecent', all: 'ringall', rr: 'rrmemory', few: 'fewestcalls', seq: 'linear', rand: 'random' };
const inv = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const GRP_STRAT_R = inv(GRP_STRAT), Q_STRAT_R = inv(Q_STRAT);

export interface Ctx {
  tenant: string; context: string; incallContext: string; outcallId: number | null;
  // Sorties réglées sur « numéro interne » : elles ignorent le numéro présenté de l'utilisateur.
  internalOutcalls?: number[];
  userIdByUuid: Map<string, number>; userUuidById: Map<number, string>;
  sndPath: Map<string, string>; sndByPath: Map<string, string>; mohName: Map<string, string>; mohByName: Map<string, string>;
  raw: { groups: Map<string, any>; queues: Map<string, any>; ivr: Map<string, any>; vms: Map<string, any>; users: Map<string, any>; incalls: Map<string, any>; schedules: Map<string, any> };
}

const items = async (w: WazoService, path: string, tenant: string) => ((await w.get<{ items: any[] }>(path, tenant))?.items ?? []);
// Membres utilisateurs d'un groupe ou d'une file, dans l'ordre de priorité.
// Wazo récent les rend dans members.users (uuid à plat) ; les anciennes versions
// dans user_queue_members (user.uuid). Lire seulement l'ancien champ faisait
// croire que le groupe était vide après chaque publication.
const memberUuids = (o: any): string[] => {
  const list: any[] = o?.members?.users ?? o?.user_queue_members ?? [];
  return [...list].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0)).map((m) => m.uuid ?? m.user?.uuid).filter(Boolean);
};

// ---------- destinations ----------
export function toDest(d: any, ctx: Ctx): Dest | null {
  if (!d || d.type === 'none') return null;
  switch (d.type) {
    case 'group': return { t: 'grp', id: `g${d.group_id}` };
    case 'queue': return { t: 'files', id: `q${d.queue_id}` };
    case 'ivr': return { t: 'svi', id: `i${d.ivr_id}` };
    case 'voicemail': return { t: 'vm', id: `v${d.voicemail_id}` };
    case 'user': { const u = ctx.userUuidById.get(Number(d.user_id)); return u ? { t: 'user', id: u } : { t: 'raw', label: 'Utilisateur inconnu', raw: d }; }
    case 'hangup': return { t: 'hang' };
    case 'sound': { const id = ctx.sndByPath.get(d.filename); return id ? { t: 'snd', id } : { t: 'raw', label: `Son ${String(d.filename).split('/').pop()}`, raw: d }; }
    case 'outcall': return { t: 'ext', num: fmtNum(d.exten ?? '') };
    case 'extension': return { t: 'ext', num: fmtNum(d.exten ?? '') };
    case 'application': if (d.application === 'directory') return { t: 'dir' }; if (d.application === 'fax_to_mail') return { t: 'raw', label: `Fax vers ${d.email ?? 'e-mail'}`, raw: d }; break;
  }
  return { t: 'raw', label: `Destination Wazo « ${d.type} »`, raw: d };
}

// Wazo joue l'accueil (greeting) une fois, puis le menu à chaque essai. Une seule
// annonce dans Telora : elle va dans le menu, pour être rejouée après une erreur.
// Un accueil et un menu différents, réglés dans Wazo, restent séparés.
const SILENCE = 'silence/1';
export function sviSounds(cur: { greeting_sound?: string | null; menu_sound?: string | null }, path: string | undefined, had: boolean) {
  const { greeting_sound: g, menu_sound: m } = cur;
  if (!path) return had ? { greeting_sound: null, menu_sound: SILENCE } : { greeting_sound: g ?? null, menu_sound: m || SILENCE };
  if (g && m && m !== g && m !== SILENCE) return { greeting_sound: path, menu_sound: m };
  return { greeting_sound: null, menu_sound: path };
}
export function fromDest(d: Dest | null | undefined, ctx: Ctx, ids: Map<string, string>): any {
  if (!d) return { type: 'none' };
  const real = (id?: string) => (id && ids.get(id)) || id || '';
  const num = (id: string, p: string) => Number(real(id).slice(p.length));
  switch (d.t) {
    case 'grp': return { type: 'group', group_id: num(d.id!, 'g') };
    case 'files': return { type: 'queue', queue_id: num(d.id!, 'q') };
    case 'svi': return { type: 'ivr', ivr_id: num(d.id!, 'i') };
    case 'vm': return { type: 'voicemail', voicemail_id: num(d.id!, 'v'), skip_instructions: false };
    case 'user': { const uid = ctx.userIdByUuid.get(real(d.id)); if (!uid) throw new Error(`Utilisateur introuvable dans Wazo (${d.id})`); return { type: 'user', user_id: uid }; }
    case 'hang': return { type: 'hangup', cause: 'normal' };
    case 'snd': { const p = ctx.sndPath.get(d.id!); if (!p) throw new Error('Annonce introuvable dans Wazo'); return { type: 'sound', filename: p, skip: false, no_answer: false }; }
    // Numéro externe : composé dans le contexte interne, qui inclut le contexte
    // sortant (écran Trunk). Pas de destination « outcall » : Wazo
    // passe outcall_id là où il attend l'identifiant d'un motif (WAZO_DSTID).
    case 'ext': return { type: 'extension', exten: DIGITS(d.num ?? ''), context: ctx.context };
    case 'dir': return { type: 'application', application: 'directory', context: ctx.context };
    case 'raw': return d.raw;
    case 'plan': throw new Error('« Plan d’appel » n’est valable que pour un numéro');
  }
  return { type: 'none' };
}

// Client sans aucun horaire : ceux de bureau, réglés dans Admin.
export const defaultHor = (): Hor => ({ id: 'new-h-bureaux', name: 'Bureaux', days: weekOf(), hol: fixedHolidays(), exc: [] });

// ---------- lecture ----------
export async function readConfig(w: WazoService, client: { wazoTenantUuid: string; wazoContext: string; mainNumber: string | null; meta: any }, postes: { ext: string; model: string; st: string }[], closure: ClosureNow | null = null): Promise<{ cfg: Config; ctx: Ctx }> {
  const tenant = client.wazoTenantUuid;
  const meta: Meta = (client.meta as Meta) ?? {};
  const [users, groups, queues, ivrs, vms, mohs, sounds, incalls, schedules, contexts, outcalls] = await Promise.all([
    items(w, '/confd/1.1/users?recurse=false', tenant), items(w, '/confd/1.1/groups', tenant), items(w, '/confd/1.1/queues', tenant),
    items(w, '/confd/1.1/ivr', tenant), items(w, '/confd/1.1/voicemails', tenant), items(w, '/confd/1.1/moh', tenant),
    w.get<any>('/confd/1.1/sounds', tenant).then((r) => r?.items ?? []).catch(() => []), items(w, '/confd/1.1/incalls', tenant),
    items(w, '/confd/1.1/schedules', tenant), items(w, '/confd/1.1/contexts?type=incall', tenant).catch(() => []),
    items(w, '/confd/1.1/outcalls', tenant).catch(() => []),
  ]);
  const ctx: Ctx = {
    tenant, context: client.wazoContext, incallContext: contexts[0]?.name ?? 'from-extern', outcallId: outcalls[0]?.id ?? null,
    internalOutcalls: outcalls.filter((o) => o.internal_caller_id === true).map((o) => Number(o.id)),
    userIdByUuid: new Map(users.map((u) => [u.uuid, u.id])), userUuidById: new Map(users.map((u) => [u.id, u.uuid])),
    sndPath: new Map(), sndByPath: new Map(), mohName: new Map(), mohByName: new Map(),
    raw: { groups: new Map(), queues: new Map(), ivr: new Map(), vms: new Map(), users: new Map(), incalls: new Map(), schedules: new Map() },
  };
  const snd: Snd[] = [];
  for (const m of mohs) { const id = `m:${m.uuid}`; ctx.mohName.set(id, m.name); ctx.mohByName.set(m.name, id); snd.push({ id, name: m.label || m.name, kind: 'moh', dur: `${(m.files ?? []).length} fichier${(m.files ?? []).length > 1 ? 's' : ''}` }); }
  for (const cat of sounds) {
    if (['system', 'recordings'].includes(cat.name)) continue;
    for (const f of cat.files ?? []) {
      const path = String(f.formats?.[0]?.path ?? '').replace(/\.[a-z0-9]+$/i, '');
      if (!path) continue;
      const id = `s:${cat.name}/${f.name}`; ctx.sndPath.set(id, path); ctx.sndByPath.set(path, id);
      snd.push({ id, name: f.name.replace(/[-_]/g, ' ').replace(/\.[a-z0-9]+$/i, ''), kind: 'ann', dur: '' });
    }
  }
  const byExt = new Map(postes.map((p) => [p.ext, p]));
  const ub: UserBase[] = users.map((u) => { const ext = u.lines?.[0]?.extensions?.[0]?.exten ?? ''; const p = byExt.get(ext); ctx.raw.users.set(u.uuid, u); return { key: u.uuid, who: nameOf(u) || 'Sans nom', ext, model: p?.model || 'Sans poste', st: p?.st || 'off', email: u.email ?? '' }; });
  // Renvois des utilisateurs (fallback « pas de réponse »), puis numéro présenté, e-mail et mobile.
  const uo: Config['uo'] = {};
  await Promise.all(users.map(async (u) => {
    const fb = await w.get<any>(`/confd/1.1/users/${u.uuid}/fallbacks`, tenant).catch(() => null);
    const d = toDest(fb?.noanswer_destination, ctx);
    if (d && !(d.t === 'vm' && u.voicemail && d.id === `v${u.voicemail.id}`)) uo[u.uuid] = { fwd: d };
  }));
  for (const u of users) uo[u.uuid] = { ...(uo[u.uuid] ?? {}), cid: readCid(u.outgoing_caller_id), email: u.email ?? '', mob: u.mobile_phone_number ?? '' };
  const grp: Grp[] = await Promise.all(groups.map(async (g) => {
    const full = (g.members || g.user_queue_members) && g.fallbacks ? g : await w.get<any>(`/confd/1.1/groups/${g.uuid}`, tenant);
    ctx.raw.groups.set(`g${g.id}`, full);
    return { id: `g${g.id}`, name: full.label || full.name, ext: full.extensions?.[0]?.exten ?? '', strat: GRP_STRAT_R[full.ring_strategy] ?? 'all', ring: full.timeout ?? 20,
      members: memberUuids(full),
      vm: meta.grpVm?.[`g${g.id}`] ?? '', moh: full.music_on_hold ? ctx.mohByName.get(full.music_on_hold) ?? '' : '', over: toDest(full.fallbacks?.noanswer_destination, ctx) };
  }));
  const files: Queue[] = await Promise.all(queues.map(async (q) => {
    const full = q.options ? q : await w.get<any>(`/confd/1.1/queues/${q.id}`, tenant);
    const fb = await w.get<any>(`/confd/1.1/queues/${q.id}/fallbacks`, tenant).catch(() => null);
    ctx.raw.queues.set(`q${q.id}`, full);
    const opt = new Map<string, string>((full.options ?? []).map((o: string[]) => [o[0], o[1]]));
    return { id: `q${q.id}`, name: full.label || full.name, ext: full.extensions?.[0]?.exten ?? '', strat: Q_STRAT_R[opt.get('strategy') ?? ''] ?? 'long', max: Math.max(1, Math.round((full.timeout ?? 120) / 60)),
      pos: opt.get('announce-position') === 'yes', moh: full.music_on_hold ? ctx.mohByName.get(full.music_on_hold) ?? '' : '',
      agents: memberUuids(full), over: toDest(fb?.noanswer_destination, ctx) };
  }));
  const svi: Ivr[] = ivrs.map((i) => { ctx.raw.ivr.set(`i${i.id}`, i); return { id: `i${i.id}`, name: i.name, ext: '', greet: ctx.sndByPath.get(i.greeting_sound || i.menu_sound) ?? '',
    keys: (i.choices ?? []).map((c: any) => ({ k: c.exten, d: toDest(c.destination, ctx) })), timeout: toDest(i.timeout_destination, ctx), invalid: toDest(i.invalid_destination, ctx) ?? toDest(i.abort_destination, ctx) }; });
  const vm: Vm[] = vms.map((v) => { ctx.raw.vms.set(`v${v.id}`, v); const us = (v.users ?? []).map((u: any) => u.uuid);
    const perso = us.length === 1 && !(meta.vmOwners ?? {})[`v${v.id}`];
    return { id: `v${v.id}`, name: v.name, kind: perso ? 'perso' : 'grp', ext: v.number, owners: perso ? us : meta.vmOwners?.[`v${v.id}`] ?? us, mail: !!v.email, email: v.email ?? '', greet: meta.vmGreet?.[`v${v.id}`] ?? '',
      ask: v.ask_password !== false, attach: v.attach_audio !== false, del: !!v.delete_messages, maxm: v.max_messages ?? 100, lang: v.language ?? 'fr_FR' }; });
  // Horaires
  const hor: Hor[] = await Promise.all(schedules.map(async (s) => {
    const full = s.open_periods ? s : await w.get<any>(`/confd/1.1/schedules/${s.id}`, tenant);
    ctx.raw.schedules.set(`h${s.id}`, full);
    const days: number[][][] = [[], [], [], [], [], [], []];
    const D = (d: any) => toDest(d, ctx), exceptional = withoutAdded(full.exceptional_periods, closure?.scheduleId === s.id ? closure!.added : []);
    for (const p of (full.open_periods ?? []).filter(ownOpen)) for (const wd of p.week_days ?? [1, 2, 3, 4, 5, 6, 7]) days[wd - 1].push([hnum(p.hours_start), hnum(p.hours_end)]);
    days.forEach((d) => d.sort((a, b) => a[0] - b[0]));
    const hol: string[] = [], exc: Hor['exc'] = [];
    for (const e of exceptional) {
      if (!ownExc(e, full.closed_destination)) continue;
      const d = `${pad(e.month_days[0])}/${pad(e.months[0])}`;
      const lbl = meta.exc?.[`h${s.id}:${d}`], y = meta.excY?.[`h${s.id}:${d}`], year = y ? { y } : {};
      if (e.hours_start === '12:00') exc.push({ id: `x${d}`, d, l: lbl || 'Fermeture exceptionnelle', mode: 'am', ...year });
      else if (lbl) exc.push({ id: `x${d}`, d, l: lbl, mode: 'closed', ...year });
      else hol.push(d);
    }
    const only = wazoOnly(full, exceptional);
    const wz = [...only.exc.map((p) => wazoPeriod(p, false, full.closed_destination, D)), ...only.open.map((p) => wazoPeriod(p, true, null, D))];
    return { id: `h${s.id}`, name: full.name || `Horaires ${s.id}`, days, hol, exc, ...(wz.length ? { wz } : {}) };
  }));
  // Numéros entrants et plan d'appel
  const main = incalls.find((i) => DIGITS(i.extensions?.[0]?.exten ?? '').endsWith(DIGITS(client.mainNumber ?? '').slice(-9))) ?? incalls[0];
  const planHor = main?.schedules?.[0]?.id ? `h${main.schedules[0].id}` : '';
  const plan: Config['plan'] = { open: main ? toDest(main.destination, ctx) : null, closed: planHor ? toDest(ctx.raw.schedules.get(planHor)?.closed_destination, ctx) : null, hor: planHor };
  const schOf = (i: any): Num['sch'] => { const s = i.schedules?.[0]?.id && ctx.raw.schedules.get(`h${i.schedules[0].id}`); return s && s.enabled !== false ? { hor: `h${s.id}`, closed: toDest(s.closed_destination, ctx) } : null; };
  const nums: Num[] = incalls.map((i) => { ctx.raw.incalls.set(`n${i.id}`, i);
    const followsPlan = i === main || (!!planHor && i.schedules?.[0]?.id && `h${i.schedules[0].id}` === planHor && JSON.stringify(i.destination) === JSON.stringify(main?.destination));
    return { id: `n${i.id}`, num: fmtNum(i.extensions?.[0]?.exten ?? ''), type: i === main ? 'Principal' : i.description || 'Ligne directe', d: followsPlan ? { t: 'plan' } : toDest(i.destination, ctx), sch: schOf(i) }; });
  if (!hor.length) {
    hor.push(defaultHor());
    plan.hor = 'new-h-bureaux';
  }
  if (!plan.hor) plan.hor = hor[0].id;
  return { cfg: { grp, files, svi, vm, snd, nums, plan, hor, users: ub, uo, xu: [], hid: [] }, ctx };
}

// ---------- écriture ----------
export interface Step { l: string; run: () => Promise<unknown> }
const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'file';
const splitName = (who: string) => { const p = who.trim().split(/\s+/); return { firstname: p[0] ?? who, lastname: p.slice(1).join(' ') }; };
// GET d'un utilisateur renvoie encore call_record_enabled (obsolète) à côté des
// call_record_*_enabled : renvoyé tel quel dans un PUT, Wazo répond 400.
export const userBody = (cur: any, patch: Record<string, unknown>) => { const { call_record_enabled: _old, ...rest } = cur ?? {}; return { ...rest, ...patch }; };

// Un utilisateur ajouté dans le brouillon puis créé dans Wazo (publication
// interrompue après sa création) ne doit plus être un ajout : sinon il apparaît
// deux fois et serait recréé à la publication suivante.
export function settleDraft(D: Config, P: Config): Config {
  const known = new Set(P.users.map((u) => u.key));
  return { ...D, hor: (D.hor ?? []).map((h) => settlePeriods(h, P.hor.find((x) => x.id === h.id))), users: P.users, xu: (D.xu ?? []).filter((x) => !known.has(x.key)) };
}

function periods(h: Hor) {
  const map = new Map<string, number[]>();
  h.days.forEach((bs, i) => bs.forEach((b) => { const k = `${hhmm(b[0])}-${hhmm(b[1])}`; map.set(k, [...(map.get(k) ?? []), i + 1]); }));
  return [...map.entries()].map(([k, wd]) => { const [s, e] = k.split('-'); return { hours_start: s, hours_end: e, week_days: wd, month_days: Array.from({ length: 31 }, (_, i) => i + 1), months: Array.from({ length: 12 }, (_, i) => i + 1) }; });
}
function exceptions(h: Hor, closed: any) {
  const one = (d: string, start: string) => { const [dd, mm] = d.split('/').map(Number); return { hours_start: start, hours_end: '23:59', week_days: [1, 2, 3, 4, 5, 6, 7], month_days: [dd], months: [mm], destination: closed }; };
  return [...h.hol.map((d) => one(d, '00:00')), ...h.exc.map((x) => one(x.d, x.mode === 'am' ? '12:00' : '00:00'))];
}

// Écrit un horaire dans Wazo, sans toucher aux périodes réglées là-bas ni à la fermeture en cours.
// to : nouvelle destination « Fermé » ; absente, celle de Wazo reste.
export async function writeSchedule(w: WazoService, t: string, h: Hor, closure: ClosureNow | null, to?: unknown) {
  const id = h.id.slice(1), cur = await w.get<any>(`/confd/1.1/schedules/${id}`, t);
  const closed = to === undefined ? cur.closed_destination : to, added = closure && String(closure.scheduleId) === id ? closure.added : [];
  const only = wazoOnly(cur, withoutAdded(cur.exceptional_periods, added), h.wzx);
  await w.put(`/confd/1.1/schedules/${id}`, { ...cur, name: h.name, timezone: cur.timezone || 'Europe/Paris', closed_destination: closed, open_periods: [...periods(h), ...only.open], exceptional_periods: [...exceptions(h, closed), ...only.exc, ...added], enabled: true }, t);
}

// Réglages d'une boîte vocale tels que Wazo les attend, à partir de ceux qu'il a déjà.
function vmBody(cur: any, v: Vm) {
  const mail = v.mail && !!v.email;
  return { ...cur, name: v.name, number: DIGITS(v.ext) || cur.number, email: mail ? v.email : null, attach_audio: mail ? v.attach !== false : cur.attach_audio,
    delete_messages: mail && v.attach !== false ? !!v.del : false, ask_password: v.ask ?? cur.ask_password ?? true, max_messages: v.maxm === undefined ? cur.max_messages ?? null : v.maxm || null, language: v.lang || cur.language };
}
// Une boîte neuve ne demande pas le code, sauf si on l'active (`ask_password` envoyé dès sa création) ;
// ses autres réglages restent ceux de Wazo tant que personne n'y a touché.
const tuned = (v: Vm) => (v.mail && !!v.email) || v.ask !== undefined || v.maxm !== undefined || v.lang !== undefined;

// Construit la liste ordonnée des appels à Wazo pour passer de P (publié) à D (brouillon).
export function planSteps(w: WazoService, P: Config, D: Config, ctx: Ctx, meta: Meta, closure: ClosureNow | null = null): { steps: Step[]; ids: Map<string, string>; meta: Meta } {
  const t = ctx.tenant, ids = new Map<string, string>(), steps: Step[] = [];
  const F = (d: Dest | null | undefined) => fromDest(d, ctx, ids);
  const byId = <T extends { id: string }>(l: T[], id: string) => l.find((x) => x.id === id);
  const newMeta: Meta = JSON.parse(JSON.stringify(meta ?? {}));
  const users = new Map(D.users.map((u) => [u.key, u]));
  const uuid = (k: string) => ids.get(k) ?? k;

  // Numéro d'un groupe ou d'une file supprimés, repris ailleurs dans le brouillon : libéré d'abord.
  const wanted = new Set([...D.grp, ...D.files].filter((x) => x.ext).map((x) => x.ext));
  for (const [kind, path, before, after] of [['groupe', 'groups', P.grp, D.grp], ['file', 'queues', P.files, D.files]] as const)
    for (const x of before as { id: string; name: string; ext: string }[]) if (wanted.has(x.ext) && !byId(after as { id: string }[], x.id)) steps.push({ l: `Numéro ${x.ext} libéré (${kind} ${x.name})`, run: async () => {
      const cur = await w.get<any>(`/confd/1.1/${path}/${x.id.slice(1)}`, t);
      for (const e of cur.extensions ?? []) await w.call('DELETE', `/confd/1.1/${path}/${path === 'groups' ? cur.uuid : cur.id}/extensions/${e.id}`, { tenant: t }); } });

  // 1. Créations (sans les liens, qui peuvent viser des éléments pas encore créés)
  for (const v of D.vm) if (isTemp(v.id) && v.kind === 'grp') steps.push({ l: `Création de la boîte vocale ${v.name}`, run: async () => {
    const body = vmBody({ number: String(8000 + Math.floor(Math.random() * 999)), context: ctx.context, language: 'fr_FR', attach_audio: false }, { ...v, ask: !!v.ask });
    if (v.maxm === undefined) delete body.max_messages; // pas touché : valeur par défaut de Wazo
    const r = await w.post<any>('/confd/1.1/voicemails', body, t); ids.set(v.id, `v${r.id}`); } });
  for (const g of D.grp) if (isTemp(g.id)) steps.push({ l: `Création du groupe ${g.name}`, run: async () => {
    const r = await w.post<any>('/confd/1.1/groups', { label: g.name, ring_strategy: GRP_STRAT[g.strat] ?? 'all', timeout: g.ring }, t); ids.set(g.id, `g${r.id}`);
    if (g.ext) { const e = await claimExten(w, t, ctx.context, 'group', g.ext); await w.put(`/confd/1.1/groups/${r.uuid}/extensions/${e.id}`, {}, t); } } });
  for (const q of D.files) if (isTemp(q.id)) steps.push({ l: `Création de la file ${q.name}`, run: async () => {
    const r = await w.post<any>('/confd/1.1/queues', { name: `${slug(q.name)}-${Date.now() % 100000}`, label: q.name, timeout: q.max * 60 }, t); ids.set(q.id, `q${r.id}`);
    if (q.ext) { const e = await claimExten(w, t, ctx.context, 'queue', q.ext); await w.put(`/confd/1.1/queues/${r.id}/extensions/${e.id}`, {}, t); } } });
  for (const i of D.svi) if (isTemp(i.id)) steps.push({ l: `Création du SVI ${i.name}`, run: async () => {
    const r = await w.post<any>('/confd/1.1/ivr', { name: i.name, menu_sound: ctx.sndPath.get(i.greet) ?? 'silence/1', timeout: 5, max_tries: 3, choices: [] }, t); ids.set(i.id, `i${r.id}`); } });
  for (const x of D.xu) steps.push({ l: `Création de l’utilisateur ${x.who}`, run: async () => {
    if (x.ext) await ensureRange(w, t, ctx.context, 'user', x.ext);
    const r = await w.post<any>('/confd/1.1/users', { ...splitName(x.who), language: 'fr_FR', lines: [{ context: ctx.context, extensions: [{ exten: x.ext, context: ctx.context }], endpoint_sip: await sipEndpoint(w, t, x.who) }] }, t);
    ids.set(x.key, r.uuid); ctx.userIdByUuid.set(r.uuid, r.id); ctx.userUuidById.set(r.id, r.uuid); } });
  for (const h of D.hor) if (isTemp(h.id)) steps.push({ l: `Création des horaires ${h.name}`, run: async () => {
    const closed = F(D.plan.closed); const r = await w.post<any>('/confd/1.1/schedules', { name: h.name, timezone: 'Europe/Paris', closed_destination: closed, open_periods: periods(h), exceptional_periods: exceptions(h, closed), enabled: true }, t); ids.set(h.id, `h${r.id}`); } });

  // 2. Boîtes vocales : réglages, boîte personnelle des utilisateurs
  for (const v of D.vm) {
    const o = byId(P.vm, v.id);
    if (o && !same({ ...o, owners: 0, greet: 0 }, { ...v, owners: 0, greet: 0 })) steps.push({ l: `Boîte vocale ${v.name}`, run: async () => {
      const cur = await w.get<any>(`/confd/1.1/voicemails/${v.id.slice(1)}`, t);
      await w.put(`/confd/1.1/voicemails/${v.id.slice(1)}`, vmBody(cur, v), t); } });
    if (v.kind === 'grp') { newMeta.vmOwners = { ...(newMeta.vmOwners ?? {}), [v.id]: v.owners }; if (v.greet) newMeta.vmGreet = { ...(newMeta.vmGreet ?? {}), [v.id]: v.greet }; }
  }
  // Messagerie personnelle activée ou retirée depuis la fiche utilisateur
  const persoOf = (C: Config, k: string) => C.vm.find((v) => v.kind === 'perso' && v.owners[0] === k);
  for (const u of [...D.users.map((x) => x.key), ...D.xu.map((x) => x.key)]) {
    if (D.hid.includes(u)) continue;
    const a = persoOf(P, u), b = persoOf(D, u);
    if (!a && b) steps.push({ l: `Messagerie de ${b.name}`, run: async () => {
      const number = DIGITS(b.ext) || DIGITS(users.get(u)?.ext ?? '') || '0';
      const r = await w.post<any>(`/confd/1.1/users/${uuid(u)}/voicemails`, { name: b.name, number, context: ctx.context, ask_password: !!b.ask }, t).catch(async () => {
        const v = await w.post<any>('/confd/1.1/voicemails', { name: b.name, number: DIGITS(b.ext), context: ctx.context, language: 'fr_FR', ask_password: !!b.ask }, t); await w.put(`/confd/1.1/users/${uuid(u)}/voicemails/${v.id}`, {}, t); return v; });
      if (!r?.id) return;
      // La boîte existe : les liens du brouillon la visent, et ses réglages faits avant publication partent aussi.
      ids.set(b.id, `v${r.id}`);
      if (tuned(b)) await w.put(`/confd/1.1/voicemails/${r.id}`, vmBody(await w.get<any>(`/confd/1.1/voicemails/${r.id}`, t), { ...b, ask: !!b.ask }), t);
    } });
    if (a && !b) steps.push({ l: `Messagerie de ${a.name} retirée`, run: async () => { await w.call('DELETE', `/confd/1.1/users/${uuid(u)}/voicemails`, { tenant: t }); await w.call('DELETE', `/confd/1.1/voicemails/${a.id.slice(1)}`, { tenant: t }).catch(() => null); } });
  }

  // 3. Groupes : réglages, membres, « si personne ne répond »
  for (const g of D.grp) {
    const o = isTemp(g.id) ? null : byId(P.grp, g.id);
    const gid = () => (ids.get(g.id) ?? g.id).slice(1);
    if (!o || o.name !== g.name || o.strat !== g.strat || o.ring !== g.ring || o.moh !== g.moh) steps.push({ l: `Groupe ${g.name} : réglages`, run: async () => {
      const cur = await w.get<any>(`/confd/1.1/groups/${gid()}`, t);
      await w.put(`/confd/1.1/groups/${cur.uuid}`, { ...cur, label: g.name, ring_strategy: GRP_STRAT[g.strat] ?? 'all', timeout: g.ring, music_on_hold: g.moh ? ctx.mohName.get(g.moh) ?? null : null }, t); } });
    if (o && o.ext !== g.ext) steps.push({ l: `Groupe ${g.name} : numéro ${g.ext}`, run: async () => {
      const cur = await w.get<any>(`/confd/1.1/groups/${gid()}`, t); const e = cur.extensions?.[0];
      if (e) await moveExten(w, t, { id: e.id, context: e.context ?? ctx.context }, 'group', g.ext);
      else { const n = await claimExten(w, t, ctx.context, 'group', g.ext); await w.put(`/confd/1.1/groups/${cur.uuid}/extensions/${n.id}`, {}, t); } } });
    if (!o || !same(o.members, g.members)) steps.push({ l: `Groupe ${g.name} : membres`, run: async () => {
      const cur = await w.get<any>(`/confd/1.1/groups/${gid()}`, t);
      await w.put(`/confd/1.1/groups/${cur.uuid}/members/users`, { users: g.members.filter((k) => !D.hid.includes(k)).map((k, i) => ({ uuid: uuid(k), priority: i })) }, t); } });
    if (!o || !same(o.over, g.over)) steps.push({ l: `Groupe ${g.name} : si personne ne répond`, run: async () => {
      const cur = await w.get<any>(`/confd/1.1/groups/${gid()}`, t); await w.put(`/confd/1.1/groups/${cur.uuid}/fallbacks`, { noanswer_destination: F(g.over) }, t); } });
    newMeta.grpVm = { ...(newMeta.grpVm ?? {}) }; if (g.vm) newMeta.grpVm[g.id] = g.vm; else delete newMeta.grpVm[g.id];
  }
  // 4. Files d'attente
  for (const q of D.files) {
    const o = isTemp(q.id) ? null : byId(P.files, q.id);
    const qid = () => (ids.get(q.id) ?? q.id).slice(1);
    if (!o || o.name !== q.name || o.strat !== q.strat || o.max !== q.max || o.pos !== q.pos || o.moh !== q.moh) steps.push({ l: `File ${q.name} : réglages`, run: async () => {
      const cur = await w.get<any>(`/confd/1.1/queues/${qid()}`, t);
      const opts = new Map<string, string>((cur.options ?? []).map((x: string[]) => [x[0], x[1]]));
      opts.set('strategy', Q_STRAT[q.strat] ?? 'leastrecent'); opts.set('announce-position', q.pos ? 'yes' : 'no'); if (q.pos) opts.set('announce-frequency', '30');
      await w.put(`/confd/1.1/queues/${qid()}`, { ...cur, label: q.name, timeout: q.max * 60, music_on_hold: q.moh ? ctx.mohName.get(q.moh) ?? null : null, options: [...opts.entries()] }, t); } });
    if (o && o.ext !== q.ext) steps.push({ l: `File ${q.name} : numéro ${q.ext}`, run: async () => {
      const cur = await w.get<any>(`/confd/1.1/queues/${qid()}`, t); const e = cur.extensions?.[0];
      if (e) await moveExten(w, t, { id: e.id, context: e.context ?? ctx.context }, 'queue', q.ext);
      else { const n = await claimExten(w, t, ctx.context, 'queue', q.ext); await w.put(`/confd/1.1/queues/${qid()}/extensions/${n.id}`, {}, t); } } });
    const before = o?.agents ?? [];
    q.agents.filter((k) => !before.includes(k)).forEach((k, i) => steps.push({ l: `File ${q.name} : ajout d’un agent`, run: () => w.put(`/confd/1.1/queues/${qid()}/members/users/${uuid(k)}`, { priority: i }, t) }));
    before.filter((k) => !q.agents.includes(k)).forEach((k) => steps.push({ l: `File ${q.name} : retrait d’un agent`, run: () => w.call('DELETE', `/confd/1.1/queues/${qid()}/members/users/${uuid(k)}`, { tenant: t }) }));
    if (!o || !same(o.over, q.over)) steps.push({ l: `File ${q.name} : si personne ne prend`, run: () => w.put(`/confd/1.1/queues/${qid()}/fallbacks`, { noanswer_destination: F(q.over) }, t) });
  }
  // 5. SVI
  for (const i of D.svi) {
    const o = isTemp(i.id) ? null : byId(P.svi, i.id);
    if (!o || !same({ ...o, ext: 0 }, { ...i, ext: 0 })) steps.push({ l: `SVI ${i.name}`, run: async () => {
      const id = (ids.get(i.id) ?? i.id).slice(1); const cur = await w.get<any>(`/confd/1.1/ivr/${id}`, t);
      await w.put(`/confd/1.1/ivr/${id}`, { ...cur, name: i.name, ...sviSounds(cur, ctx.sndPath.get(i.greet), !!o?.greet),
        choices: i.keys.filter((k) => k.d).map((k) => ({ exten: k.k, destination: F(k.d) })), timeout_destination: F(i.timeout), invalid_destination: null, abort_destination: i.invalid ? F(i.invalid) : null }, t); } });
  }
  // 6. Utilisateurs : nom, poste, renvoi
  for (const [k, o] of Object.entries(D.uo)) {
    if (D.hid.includes(k)) continue;
    const a = P.uo[k] ?? {}, base = users.get(k);
    if (o.who !== undefined && o.who !== (a.who ?? base?.who) && base) steps.push({ l: `Utilisateur ${o.who} : nom`, run: async () => {
      const cur = await w.get<any>(`/confd/1.1/users/${k}`, t); await w.put(`/confd/1.1/users/${k}`, userBody(cur, splitName(o.who!)), t); } });
    if (o.ext !== undefined && o.ext !== (a.ext ?? base?.ext) && base) steps.push({ l: `Utilisateur ${o.who ?? base.who} : poste ${o.ext}`, run: async () => {
      const cur = await w.get<any>(`/confd/1.1/users/${k}`, t); const e = cur.lines?.[0]?.extensions?.[0]; if (e) await moveExten(w, t, { id: e.id, context: e.context ?? ctx.context }, 'user', o.ext!); } });
    if (!same(o.fwd ?? null, a.fwd ?? null)) steps.push({ l: `Utilisateur ${o.who ?? base?.who ?? ''} : renvoi`, run: async () => {
      let d = o.fwd ? F(o.fwd) : { type: 'none' };
      if (!o.fwd) { const cur = await w.get<any>(`/confd/1.1/users/${uuid(k)}`, t); if (cur.voicemail?.id) d = { type: 'voicemail', voicemail_id: cur.voicemail.id }; }
      await w.put(`/confd/1.1/users/${uuid(k)}/fallbacks`, { noanswer_destination: d }, t); } });
    // Numéro présenté, e-mail et mobile : un seul envoi, seulement ce qui a changé.
    const was = { cid: a.cid ?? CID_DEFAULT, email: a.email ?? '', mob: a.mob ?? '' };
    const chg: string[] = [], put: Record<string, string | null> = {}, bad: string[] = [];
    const nc = o.cid !== undefined ? normCidValue(o.cid) : undefined, ne = o.email !== undefined ? normEmail(o.email) : undefined, nm = o.mob !== undefined ? normMobile(o.mob) : undefined;
    if (nc !== undefined && nc !== normCidValue(was.cid)) { if (nc === null) bad.push('numéro présenté'); else { put.outgoing_caller_id = nc; chg.push(`numéro présenté ${cidLabel(nc)}`); } }
    if (ne !== undefined && ne !== normEmail(was.email)) { if (ne === null) bad.push('e-mail'); else { put.email = ne || null; chg.push(ne ? 'e-mail' : 'e-mail retiré'); } }
    if (nm !== undefined && nm !== normMobile(was.mob)) { if (nm === null) bad.push('mobile'); else { put.mobile_phone_number = nm || null; chg.push(nm ? 'mobile' : 'mobile retiré'); } }
    const uname = o.who ?? base?.who ?? D.xu.find((x) => x.key === k)?.who ?? '';
    if (bad.length) steps.push({ l: `Utilisateur ${uname} : ${bad.join(', ')}`, run: async () => { throw new Error(`${bad.join(', ')} invalide`); } });
    else if (chg.length && (base || D.xu.some((x) => x.key === k))) steps.push({ l: `Utilisateur ${uname} : ${chg.join(', ')}`, run: async () => {
      const cur = await w.get<any>(`/confd/1.1/users/${uuid(k)}`, t); await w.put(`/confd/1.1/users/${uuid(k)}`, userBody(cur, put), t); } });
  }
  // Une sortie réglée sur « numéro interne » ignore le numéro présenté de l'utilisateur
  // (wazo-agid) : dès qu'un utilisateur a son propre numéro, elle repasse en numéro normal.
  const own = new Set<string>([...Object.keys(P.uo ?? {}), ...Object.keys(D.uo ?? {})]);
  const anyOwn = [...own].some((k) => !D.hid.includes(k) && (D.uo[k]?.cid ?? P.uo[k]?.cid ?? CID_DEFAULT) !== CID_DEFAULT);
  if (anyOwn) for (const oid of ctx.internalOutcalls ?? []) steps.push({ l: `Sortie ${oid} : numéro présenté propre à chaque utilisateur`, run: async () => {
    const cur = await w.get<any>(`/confd/1.1/outcalls/${oid}`, t); if (cur.internal_caller_id) await w.put(`/confd/1.1/outcalls/${oid}`, { ...cur, internal_caller_id: false }, t); } });
  // 6 bis. Téléphones connus par leur MAC (import Synapse) : créés dans le tenant,
  // ou repris s'ils se sont déjà annoncés, puis attribués à la ligne de leur utilisateur.
  // Plusieurs utilisateurs avec la même MAC : c'est une borne DECT, chacun y prend un compte.
  for (const [k, dv] of Object.entries(newMeta.devices ?? {})) {
    if (D.hid.includes(k) || !(users.has(k) || D.xu.some((x) => x.key === k))) continue;
    const who = users.get(k)?.who ?? D.xu.find((x) => x.key === k)?.who ?? '';
    steps.push({ l: `Téléphone de ${who} (${dv.mac})`, run: async () => {
      const u = await w.get<any>(`/confd/1.1/users/${uuid(k)}`, t);
      const lineId = u.lines?.[0]?.id;
      if (!lineId) throw new Error(`${who} n’a pas de ligne`);
      const line = await w.get<any>(`/confd/1.1/lines/${lineId}`, t);
      if (line.device_id) return;
      const isMac = (d: any) => String(d.mac ?? '').toLowerCase() === dv.mac;
      let dev = (await items(w, '/confd/1.1/devices', t)).find(isMac);
      if (!dev) {
        const un = (await items(w, '/confd/1.1/devices/unallocated', t).catch(() => [])).find(isMac);
        if (un) { await w.put(`/confd/1.1/devices/unallocated/${encodeURIComponent(un.id)}`, undefined, t); dev = un; }
      }
      if (!dev) dev = await w.post<any>('/confd/1.1/devices', { mac: dv.mac, ...(dv.sn ? { sn: dv.sn } : {}), description: (dv.model || who).slice(0, 80) }, t);
      await applySlot(w, t, { ...line, id: lineId }, dev.id, await planSlot(w, t, dev, lineId)); } });
    delete newMeta.devices![k];
  }

  // 7. Horaires (et destination « Fermé » du plan) puis numéros entrants
  const planHor = D.plan.hor;
  for (const h of D.hor) {
    const o = isTemp(h.id) ? null : byId(P.hor, h.id);
    const closedChanged = h.id === planHor && !same(P.plan.closed, D.plan.closed);
    if (o && (closedChanged || !same(o, h))) steps.push({ l: `Horaires ${h.name}`, run: async () => {
      await writeSchedule(w, t, h, closure, h.id === planHor ? F(D.plan.closed) : undefined); } });
    // Le motif d'une fermeture retirée part avec elle : sinon un jour férié ajouté à la même date le reprendrait.
    const others = <T>(m: Record<string, T> = {}) => Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith(`${h.id}:`)));
    newMeta.exc = { ...others(newMeta.exc), ...Object.fromEntries(h.exc.map((x) => [`${h.id}:${x.d}`, x.l])) };
    newMeta.excY = { ...others(newMeta.excY), ...Object.fromEntries(h.exc.flatMap((x) => (x.y ? [[`${h.id}:${x.d}`, x.y]] : []))) };
  }
  const sameNum = (n: { d: Dest | null }) => n.d?.t === 'plan';
  for (const n of D.nums) {
    const o = byId(P.nums, n.id);
    const destChanged = !o || !same(o.d, n.d) || (sameNum(n) && (!same(P.plan.open, D.plan.open) || P.plan.hor !== D.plan.hor));
    if (!destChanged) continue;
    steps.push({ l: `Numéro ${n.num}`, run: async () => {
      const dest = sameNum(n) ? F(D.plan.open) : F(n.d);
      let id = o ? n.id.slice(1) : '';
      if (!o) { const r = await w.post<any>('/confd/1.1/incalls', { destination: dest, description: n.type }, t); id = String(r.id);
        const e = await w.post<any>('/confd/1.1/extensions', { exten: DIGITS(n.num), context: ctx.incallContext }, t); await w.put(`/confd/1.1/incalls/${id}/extensions/${e.id}`, {}, t); }
      else { const cur = await w.get<any>(`/confd/1.1/incalls/${id}`, t); await w.put(`/confd/1.1/incalls/${id}`, { ...cur, destination: dest }, t); }
      const cur = await w.get<any>(`/confd/1.1/incalls/${id}`, t);
      const want = sameNum(n) ? Number((ids.get(planHor) ?? planHor).slice(1)) : null;
      for (const s of cur.schedules ?? []) if (s.id !== want) await w.call('DELETE', `/confd/1.1/incalls/${id}/schedules/${s.id}`, { tenant: t });
      if (want && !(cur.schedules ?? []).some((s: any) => s.id === want)) await w.put(`/confd/1.1/incalls/${id}/schedules/${want}`, {}, t); } });
  }

  // 8. Suppressions, en dernier
  for (const n of P.nums) if (!byId(D.nums, n.id)) steps.push({ l: `Numéro ${n.num} retiré`, run: () => w.call('DELETE', `/confd/1.1/incalls/${n.id.slice(1)}`, { tenant: t }) });
  for (const i of P.svi) if (!byId(D.svi, i.id)) steps.push({ l: `SVI ${i.name} supprimé`, run: () => w.call('DELETE', `/confd/1.1/ivr/${i.id.slice(1)}`, { tenant: t }) });
  for (const q of P.files) if (!byId(D.files, q.id)) steps.push({ l: `File ${q.name} supprimée`, run: () => w.call('DELETE', `/confd/1.1/queues/${q.id.slice(1)}`, { tenant: t }) });
  for (const g of P.grp) if (!byId(D.grp, g.id)) steps.push({ l: `Groupe ${g.name} supprimé`, run: async () => { const cur = await w.get<any>(`/confd/1.1/groups/${g.id.slice(1)}`, t); await w.call('DELETE', `/confd/1.1/groups/${cur.uuid}`, { tenant: t }); } });
  for (const v of P.vm) if (v.kind === 'grp' && !byId(D.vm, v.id)) steps.push({ l: `Boîte vocale ${v.name} supprimée`, run: () => w.call('DELETE', `/confd/1.1/voicemails/${v.id.slice(1)}`, { tenant: t }) });
  for (const h of P.hor) if (!isTemp(h.id) && !byId(D.hor, h.id)) steps.push({ l: `Horaires ${h.name} supprimés`, run: () => w.call('DELETE', `/confd/1.1/schedules/${h.id.slice(1)}`, { tenant: t }) });
  for (const k of D.hid) if (!P.hid.includes(k) && users.has(k)) steps.push({ l: `Utilisateur ${users.get(k)!.who} retiré`, run: () => w.call('DELETE', `/confd/1.1/users/${k}?recursive=true`, { tenant: t }) });
  // Interception : le groupe « Tous » suit les arrivées et départs d'utilisateurs.
  if (D.xu.length || D.hid.some((k) => !P.hid.includes(k))) steps.push({ l: 'Interception : groupe « Tous » à jour', run: () => syncAllPickup(w, t) });
  log.log(`${steps.length} opération(s) prévues`);
  return { steps, ids, meta: newMeta };
}

// Remplace les identifiants provisoires du brouillon par ceux de Wazo.
export function remapIds<T>(data: T, ids: Map<string, string>): T {
  let s = JSON.stringify(data);
  // « id:jj/mm » : libellé d'une fermeture exceptionnelle (meta.exc).
  for (const [a, b] of ids) s = s.split(`"${a}"`).join(`"${b}"`).split(`"${a}:`).join(`"${b}:`);
  return JSON.parse(s) as T;
}
export { hhmm };
