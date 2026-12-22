// Trunks SIP : modèles d'opérateur, options PJSIP envoyées à wazo-confd,
// lecture inverse et réglages avancés. Fonctions pures, testées à part
// (test/raccordement.test.js).
//
// Principe : les « paramètres » (identifiant, numéro, serveur...) produisent
// les options PJSIP du modèle ; les réglages avancés sont des surcharges par
// section (même clé = remplacée, valeur vide = retirée). À la lecture, les
// surcharges sont l'écart entre Wazo et ce que le modèle produirait : rien
// n'est stocké ailleurs que dans Wazo.
import { normCid } from './raccordement.rules';
import { stored } from '../settings/store';

export const SECS = ['endpoint', 'aor', 'auth', 'outbound_auth', 'registration', 'registration_outbound_auth', 'identify'] as const;
export type Sec = (typeof SECS)[number];
export type Opts = [string, string][];
export type Sections = Record<Sec, Opts>;
// « unyc » a son propre montage SIP ; tous les autres opérateurs suivent le montage standard.
export type Model = string;
export type Transport = 'udp' | 'tcp' | 'tls';
export type CidFormat = '+E164' | 'E164' | 'national';

export interface TrunkParams {
  model: Model; label: string; username: string; authUser: string; number: string; callerId: string;
  host: string; port: number; transport: Transport; domain: string; proxy: string; proxy2: string;
  register: boolean; codecs: string[]; cidFormat: CidFormat;
}
export interface TrunkInput extends Partial<Omit<TrunkParams, 'model' | 'register' | 'codecs'>> {
  model: Model; register: boolean; codecs: string[]; host: string; port: number; transport: Transport; cidFormat: CidFormat;
  password?: string; context?: string; templates?: string[]; opts?: Partial<Record<Sec, { k: string; v: string }[]>>;
}

// Ce qui est commun à tous les clients d'un opérateur. Jamais d'identifiant,
// de numéro ni de mot de passe : ils sont propres à chaque client.
// `backup` : proxy de secours proposé dans Avancé (pas posé par défaut).
export interface ModelDef { l: string; host: string; port: number; transport: Transport; domain: string; proxy: string; backup: string; register: boolean; cidFormat: CidFormat }
// Opérateurs d'origine, modifiables et complétables dans Admin (« generic » sert de secours).
export const MODELS: Record<string, ModelDef> = {
  unyc: { l: 'UNYC', host: 'pbx.eqinoxe.com', port: 5060, transport: 'udp', domain: 'pbx.eqinoxe.com', proxy: 'sippbx.eqinoxe.com', backup: 'sippbx2.eqinoxe.com', register: true, cidFormat: 'national' },
  orange: { l: 'Orange', host: '', port: 5060, transport: 'udp', domain: '', proxy: '', backup: '', register: false, cidFormat: '+E164' },
  generic: { l: 'Autre', host: '', port: 5060, transport: 'udp', domain: '', proxy: '', backup: '', register: true, cidFormat: 'national' },
};
// Codecs de base, dans l'ordre de préférence.
export const BASE_CODECS = ['alaw', 'ulaw', 'g722'];
export const baseCodecs = (): string[] => stored<string[]>('operators.codecs') ?? BASE_CODECS;
export function models(): Record<string, ModelDef> {
  const l = stored<(ModelDef & { id: string })[]>('operators.models');
  return l ? Object.fromEntries(l.map(({ id, ...m }) => [id, m])) : MODELS;
}
const modelOf = (id: unknown): ModelDef | undefined => { const m = models(); return typeof id === 'string' && Object.hasOwn(m, id) ? m[id] : undefined; };
export const CODECS = ['alaw', 'ulaw', 'g722', 'g729', 'opus', 'gsm', 'ilbc', 'g726', 'speex'];

// Clés PJSIP modifiables par section (liste blanche). Absentes volontairement :
// type, context, subscribe_context, set_var, transport, aors, auth, endpoint...
// (routage des appels, donc fraude) et les mots de passe.
export const KNOWN: Record<Sec, string[]> = {
  endpoint: ['100rel', 'accept_multiple_sdp_answers', 'accountcode', 'acl', 'allow_overlap', 'allow_transfer', 'allow_unauthenticated_options', 'asymmetric_rtp_codec',
    'bind_rtp_to_media_address', 'bundle', 'callerid', 'callerid_privacy', 'callerid_tag', 'codec_prefs_incoming_answer', 'codec_prefs_incoming_offer', 'codec_prefs_outgoing_answer',
    'codec_prefs_outgoing_offer', 'connected_line_method', 'contact_acl', 'contact_deny', 'contact_permit', 'contact_user', 'cos_audio', 'cos_video', 'deny', 'direct_media',
    'direct_media_glare_mitigation', 'direct_media_method', 'disable_direct_media_on_nat', 'dtmf_mode', 'fax_detect', 'fax_detect_timeout', 'follow_early_media_fork', 'force_avp',
    'force_rport', 'from_domain', 'from_user', 'g726_non_standard', 'ice_support', 'identify_by', 'ignore_183_without_sdp', 'inband_progress', 'incoming_call_offer_pref', 'language',
    'max_audio_streams', 'max_video_streams', 'media_address', 'media_encryption', 'media_encryption_optimistic', 'media_use_received_transport', 'moh_passthrough', 'moh_suggest',
    'notify_early_inuse_ringing', 'outbound_proxy', 'outgoing_call_offer_pref', 'permit', 'preferred_codec_only', 'redirect_method', 'refer_blind_progress', 'rewrite_contact',
    'rpid_immediate', 'rtcp_mux', 'rtp_ipv6', 'rtp_keepalive', 'rtp_symmetric', 'rtp_timeout', 'rtp_timeout_hold', 'sdp_owner', 'sdp_session', 'send_connected_line', 'send_diversion',
    'send_history_info', 'send_pai', 'send_rpid', 'suppress_q850_reason_headers', 't38_udptl', 't38_udptl_ec', 't38_udptl_ipv6', 't38_udptl_maxdatagram', 't38_udptl_nat', 'timers',
    'timers_min_se', 'timers_sess_expires', 'tone_zone', 'tos_audio', 'tos_video', 'trust_connected_line', 'trust_id_inbound', 'trust_id_outbound', 'use_avpf', 'use_ptime', 'user_eq_phone'],
  aor: ['authenticate_qualify', 'contact', 'default_expiration', 'max_contacts', 'maximum_expiration', 'minimum_expiration', 'outbound_proxy', 'qualify_2xx_only', 'qualify_frequency',
    'qualify_timeout', 'remove_existing', 'remove_unavailable', 'support_path'],
  auth: ['auth_type', 'nonce_lifetime', 'realm', 'username'],
  outbound_auth: ['auth_type', 'nonce_lifetime', 'realm'],
  registration: ['auth_rejection_permanent', 'client_uri', 'contact_header_params', 'contact_user', 'expiration', 'fatal_retry_interval', 'forbidden_retry_interval', 'line', 'max_random_initial_delay',
    'max_retries', 'outbound_proxy', 'retry_interval', 'security_mechanisms', 'security_negotiation', 'server_uri', 'support_outbound', 'support_path'],
  registration_outbound_auth: ['auth_type', 'nonce_lifetime', 'realm'],
  identify: ['match', 'match_header', 'match_request_uri', 'srv_lookups'],
};
// Clés produites par les paramètres (codecs, identifiant) : réglées ailleurs.
export const MANAGED: Record<Sec, string[]> = {
  endpoint: ['allow', 'disallow'], aor: [], auth: [], outbound_auth: ['username'], registration: [], registration_outbound_auth: ['username'], identify: [],
};
const SECRET = ['password', 'md5_cred'];
const INT = new Set(['expiration', 'retry_interval', 'max_retries', 'forbidden_retry_interval', 'fatal_retry_interval', 'max_random_initial_delay', 'qualify_frequency', 'qualify_timeout',
  'rtp_timeout', 'rtp_timeout_hold', 'rtp_keepalive', 'timers_sess_expires', 'timers_min_se', 'max_contacts', 'default_expiration', 'maximum_expiration', 'minimum_expiration',
  'nonce_lifetime', 'max_audio_streams', 'max_video_streams', 't38_udptl_maxdatagram', 'fax_detect_timeout', 'cos_audio', 'cos_video']);

export const HOST_RE = /^(?=.{1,253}$)([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
export const USER_RE = /^[A-Za-z0-9._+-]{1,64}$/;
export const PASS_RE = /^[\x21-\x7e]{8,128}$/; // ASCII imprimable, sans espace
export const LABEL_RE = /^[\p{L}\p{N} ._'()+-]{2,64}$/u;
const MATCH_RE = /^[A-Za-z0-9.:/-]{1,255}$/;

// Une valeur part telle quelle dans pjsip.conf : pas de retour à la ligne ni de
// caractère de contrôle, pas de guillemet, « ; » seulement échappé (« \; »).
export function badValue(v: string): string | null {
  if (v.length > 255) return '255 caractères au plus';
  if (/[\x00-\x1f\x7f"]/.test(v)) return 'ni retour à la ligne ni guillemet';
  const rest = v.replace(/\\;/g, '');
  if (rest.includes(';')) return 'le « ; » doit être écrit « \\; »';
  if (rest.includes('\\')) return 'la barre « \\ » ne sert qu’à écrire « \\; »';
  return null;
}

export function checkOpt(sec: Sec, k: string, v: string): string | null {
  if (!KNOWN[sec].includes(k)) return `Avancé, ${sec} : l’option « ${k} » n’est pas autorisée`;
  const e = badValue(v); if (e) return `Avancé, ${sec}, ${k} : ${e}`;
  if (!v) return null;
  if (INT.has(k) && !/^\d{1,7}(\.\d{1,3})?$/.test(v)) return `Avancé, ${sec}, ${k} : nombre attendu`;
  if (k === 'match' && !v.split(',').every((x) => MATCH_RE.test(x.trim()))) return `Avancé, identify, match : adresses IP, réseaux ou noms d’hôte séparés par des virgules`;
  return null;
}

// ---------- génération ----------
const empty = (): Sections => ({ endpoint: [], aor: [], auth: [], outbound_auth: [], registration: [], registration_outbound_auth: [], identify: [] });

// Options du modèle, sans surcharge. Le modèle UNYC reproduit la configuration
// d'un trunk Wazo en service chez UNYC (enregistrement via le proxy sortant,
// appels entrants reconnus à l'en-tête Contact qui porte le numéro du trunk).
export function generate(p: TrunkParams, password: string | null): Sections {
  const s = empty();
  const tp = p.transport === 'udp' ? '' : `\\;transport=${p.transport}`;
  const dom = p.domain || p.host;
  const user = p.username;
  const auth: Opts = user ? [['username', p.authUser || user], ...(password ? [['password', password] as [string, string]] : [])] : [];
  const allow: [string, string] = ['allow', `!all,${p.codecs.join(',')}`];
  const proxy: Opts = p.proxy ? [['outbound_proxy', `sip:${p.proxy}\\;lr`]] : [];
  if (p.model === 'unyc') {
    s.endpoint = [allow, ...(user ? [['contact_user', user] as [string, string]] : []), ['identify_by', 'header,username']];
    s.aor = [['contact', `sip:${user ? `${user}@` : ''}${p.proxy || `${p.host}:${p.port}`}${tp}`]];
    s.identify = [['match', [p.proxy || p.host, p.proxy2].filter(Boolean).join(',')], ...(p.number ? [['match_header', `Contact: /<sip:${p.number}@.*>/`] as [string, string]] : [])];
  } else {
    s.endpoint = [allow, ...(p.domain && p.domain !== p.host ? [['from_domain', p.domain] as [string, string]] : [])];
    s.aor = [['contact', `sip:${p.host}:${p.port}${tp}`], ['qualify_frequency', '60'], ...proxy];
    s.identify = [['match', [...new Set([p.host, p.proxy, p.proxy2].filter(Boolean))].join(',')]];
  }
  if (p.register && user) {
    // UNYC envoie l'appel à l'adresse enregistrée et met le numéro composé dans l'en-tête
    // To (« Get DID From : To » sur Yeastar). Avec contact_user = s, l'extension « s » du
    // contexte entrant de Wazo lit le To et route vers le bon numéro entrant (chaque SDA).
    s.registration = [['line', 'yes'], ...proxy, ['contact_user', p.model === 'unyc' ? 's' : p.number || user], ['server_uri', `sip:${p.host}:${p.port}${tp}`], ['expiration', '600'], ['client_uri', `sip:${user}@${dom}:${p.port}`]];
    s.registration_outbound_auth = auth;
  }
  s.outbound_auth = auth;
  return s;
}

// Surcharges : une clé surchargée remplace toutes ses valeurs générées, à la
// même place ; une valeur vide la retire.
export function applyOpts(gen: Opts, ov: Opts): Opts {
  const keys = new Set(ov.map(([k]) => k)); const done = new Set<string>(); const out: Opts = [];
  for (const [k, v] of gen) {
    if (!keys.has(k)) { out.push([k, v]); continue; }
    if (done.has(k)) continue;
    done.add(k); out.push(...ov.filter(([a, b]) => a === k && b));
  }
  for (const [k, v] of ov) if (!done.has(k) && v) out.push([k, v]);
  return out;
}
const editable = (sec: Sec, k: string) => KNOWN[sec].includes(k) && !MANAGED[sec].includes(k);
// Écart entre Wazo et le modèle, sur les seules clés modifiables.
export function diffOpts(sec: Sec, eff: Opts, gen: Opts): Opts {
  const keys = [...new Set([...gen.map(([k]) => k), ...eff.map(([k]) => k)])].filter((k) => editable(sec, k));
  const out: Opts = [];
  for (const k of keys) {
    const a = eff.filter(([x]) => x === k).map(([, v]) => v); const b = gen.filter(([x]) => x === k).map(([, v]) => v);
    if (a.join('\n') === b.join('\n')) continue;
    if (!a.length) out.push([k, '']); else out.push(...a.map((v) => [k, v] as [string, string]));
  }
  return out;
}
// Options posées dans Wazo hors de Telora (ni modifiables ici ni générées) :
// gardées telles quelles à l'enregistrement, affichées en lecture seule.
export function foreignOpts(sec: Sec, eff: Opts): Opts {
  return eff.filter(([k]) => !KNOWN[sec].includes(k) && !MANAGED[sec].includes(k) && !SECRET.includes(k));
}

// Toutes les sections pour wazo-confd : modèle + surcharges + options étrangères.
export function build(p: TrunkParams, opts: Partial<Record<Sec, Opts>>, password: string | null, foreign: Partial<Record<Sec, Opts>> = {}): Record<`${Sec}_section_options`, Opts> {
  const g = generate(p, password);
  const out: any = {};
  for (const s of SECS) out[`${s}_section_options`] = [...applyOpts(g[s], opts[s] ?? []), ...(foreign[s] ?? [])];
  // Authentification demandée à l'opérateur : même mot de passe que le compte.
  if (password && out.auth_section_options.some(([k]: [string]) => k === 'username')) out.auth_section_options.push(['password', password]);
  return out;
}

// ---------- lecture ----------
const get = (o: Opts | undefined, k: string) => (o ?? []).find(([a]) => a === k)?.[1] ?? '';
function uri(u: string) {
  const m = String(u ?? '').replace(/\\;/g, ';').match(/^sips?:(?:([^@;>]*)@)?([^:;>]+)(?::(\d+))?([^>]*)/i);
  if (!m) return null;
  return { user: m[1] ?? '', host: m[2].toLowerCase(), port: m[3] ? Number(m[3]) : null, tp: (m[4].match(/;transport=(\w+)/i)?.[1] ?? '').toLowerCase() };
}
const secOf = (ep: any, s: Sec): Opts => (ep?.[`${s}_section_options`] ?? []) as Opts;

export interface TrunkMeta { model?: string; cid?: string; number?: string }
// Paramètres d'un trunk relus dans Wazo (jamais le mot de passe).
export function readParams(ep: any, trunk: any, meta: TrunkMeta = {}): TrunkParams & { hasPassword: boolean } {
  const model: Model = modelOf(meta.model) ? meta.model! : 'generic';
  const e = secOf(ep, 'endpoint'), aor = secOf(ep, 'aor'), reg = secOf(ep, 'registration'), idf = secOf(ep, 'identify');
  const oa = secOf(ep, 'outbound_auth').length ? secOf(ep, 'outbound_auth') : secOf(ep, 'registration_outbound_auth');
  const authRaw = get(oa, 'username');
  const su = uri(get(reg, 'server_uri')), cu = uri(get(reg, 'client_uri')), ac = uri(get(aor, 'contact'));
  const op = uri(get(reg, 'outbound_proxy') || get(aor, 'outbound_proxy'));
  const username = model === 'unyc' ? get(e, 'contact_user') || authRaw || cu?.user || '' : cu?.user || authRaw || get(e, 'contact_user') || '';
  const host = su?.host || (model === 'unyc' ? '' : ac?.host) || '';
  const proxy = op?.host || (model === 'unyc' && ac?.host !== host ? ac?.host ?? '' : '');
  const match = get(idf, 'match').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  const proxy2 = match.find((m) => m !== host && m !== proxy && m !== (proxy || host)) ?? '';
  const tname = String(ep?.transport?.name ?? '').replace(/^transport-/, '');
  const transport = (['udp', 'tcp', 'tls'].includes(tname) ? tname : su?.tp || ac?.tp || 'udp') as Transport;
  const fromMatch = get(idf, 'match_header').match(/sip:([0-9+]+)@/)?.[1] ?? '';
  const regUser = get(reg, 'contact_user').replace(/^s$/, '');
  const pw = get(secOf(ep, 'outbound_auth'), 'password') || get(secOf(ep, 'registration_outbound_auth'), 'password');
  return {
    model, label: ep?.label || trunk?.endpoint_sip?.label || '', username, authUser: authRaw && authRaw !== username ? authRaw : '',
    number: meta.number || (regUser && regUser !== username ? regUser : '') || fromMatch, callerId: meta.cid ?? '',
    host, port: su?.port || ac?.port || 5060, transport, domain: cu?.host || get(e, 'from_domain') || '', proxy, proxy2,
    register: reg.length > 0, codecs: get(e, 'allow').replace(/!all,?/g, '').split(',').map((s) => s.trim()).filter(Boolean),
    cidFormat: (trunk?.outgoing_caller_id_format ?? modelOf(model)!.cidFormat) as CidFormat, hasPassword: !!pw,
  };
}
// Surcharges et options étrangères d'un trunk, par section.
export function readOpts(ep: any, p: TrunkParams) {
  const g = generate(p, null);
  const opts = {} as Record<Sec, { k: string; v: string }[]>; const foreign = {} as Record<Sec, Opts>;
  for (const s of SECS) {
    opts[s] = diffOpts(s, secOf(ep, s), g[s]).map(([k, v]) => ({ k, v }));
    foreign[s] = foreignOpts(s, secOf(ep, s));
  }
  return { opts, foreign };
}
// Mot de passe actuel dans Wazo (pour le garder quand il n'est pas changé).
export function currentPassword(ep: any): string | null {
  for (const s of ['outbound_auth', 'registration_outbound_auth'] as Sec[]) { const p = get(secOf(ep, s), 'password'); if (p) return p; }
  return null;
}

// ---------- contrôle ----------
// Numéro du trunk : français rangé en 0XXXXXXXXX, sinon chiffres seuls.
export function normNumber(v?: string | null): string | null {
  const s = (v ?? '').replace(/[\s.\-()]/g, '');
  if (!s) return '';
  const n = normCid(s);
  if (n && n !== 'invalide') return n;
  return /^\+?\d{3,20}$/.test(s) ? s : null;
}

// Paramètres complets (valeurs du modèle pour ce qui manque) et contrôlés.
export function normParams(t: TrunkInput): TrunkParams {
  const m = modelOf(t.model) ?? modelOf('generic')!; // opérateur inconnu : refusé par checkTrunk
  const number = normNumber(t.number) ?? (t.number ?? '').trim();
  const cid = normCid(t.callerId);
  const low = (v?: string) => (v ?? '').trim().toLowerCase();
  return {
    model: t.model, label: (t.label ?? '').trim() || number || m.l, username: (t.username ?? '').trim(), authUser: (t.authUser ?? '').trim(),
    number, callerId: cid && cid !== 'invalide' ? cid : (t.callerId ?? '').trim(),
    // Champ absent (formulaire simple) : valeur du modèle ; champ vidé (Avancé) : vide.
    host: low(t.host) || m.host, port: Number(t.port) || m.port, transport: t.transport || m.transport,
    domain: t.domain === undefined ? m.domain : low(t.domain), proxy: t.proxy === undefined ? m.proxy : low(t.proxy), proxy2: low(t.proxy2),
    register: !!t.register, codecs: t.codecs?.length ? [...t.codecs] : [...baseCodecs()], cidFormat: t.cidFormat || m.cidFormat,
  };
}
export function optsOf(t: TrunkInput): Partial<Record<Sec, Opts>> {
  const o: Partial<Record<Sec, Opts>> = {};
  for (const s of SECS) o[s] = (t.opts?.[s] ?? []).map((r) => [String(r.k ?? '').trim(), String(r.v ?? '').trim()] as [string, string]).filter(([k]) => k);
  return o;
}

// Contrôles métier (en plus des DTO) : renvoie la première erreur en clair.
export function checkTrunk(t: TrunkInput, p: TrunkParams, opts: Partial<Record<Sec, Opts>>, needPassword: boolean): string | null {
  if (!modelOf(t.model)) return 'Opérateur inconnu : recharge la page';
  if (!LABEL_RE.test(p.label)) return 'Nom : 2 à 64 lettres, chiffres ou espaces';
  if (!HOST_RE.test(p.host)) return 'Serveur : nom d’hôte ou adresse IP attendu, sans « sip: » ni port';
  for (const [k, l] of [['domain', 'Domaine SIP'], ['proxy', 'Proxy sortant'], ['proxy2', 'Proxy de secours']] as const) if (p[k] && !HOST_RE.test(p[k])) return `${l} : nom d’hôte attendu, sans « sip: » ni port`;
  if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) return 'Port : 1 à 65535';
  if ((p.register || p.model === 'unyc') && !p.username) return 'Identifiant SIP obligatoire';
  if (p.username && !USER_RE.test(p.username)) return 'Identifiant SIP : lettres, chiffres, point, tiret, + ou _';
  if (p.authUser && !USER_RE.test(p.authUser)) return 'Identifiant d’authentification : lettres, chiffres, point, tiret, + ou _';
  if (normNumber(t.number) === null) return 'Numéro du trunk : 10 chiffres attendus, par exemple 02 41 63 55 70';
  if (p.model === 'unyc' && !p.number) return 'Numéro du trunk obligatoire';
  if (p.callerId && normCid(p.callerId) === 'invalide') return 'Numéro présenté : 10 chiffres attendus, par exemple 02 41 63 55 70';
  if (t.password && /[;"\\]/.test(t.password)) return 'Mot de passe : les caractères ; " et \\ ne passent pas dans la configuration SIP';
  if (t.password && !PASS_RE.test(t.password)) return 'Mot de passe : 8 à 128 caractères, sans espace';
  if (needPassword && p.username && !t.password) return 'Mot de passe SIP obligatoire';
  if (!p.codecs.length || p.codecs.length > 8 || new Set(p.codecs).size !== p.codecs.length || p.codecs.some((c) => !CODECS.includes(c))) return 'Codecs : un à huit codecs de la liste, sans doublon';
  for (const s of SECS) {
    const o = opts[s] ?? [];
    if (o.length > 60) return `Avancé, ${s} : 60 options au plus`;
    for (const [k, v] of o) { const e = checkOpt(s, k, v); if (e) return e; }
  }
  return null;
}

// Pour le journal : jamais de mot de passe.
export function safeParams(p: TrunkParams, opts?: Partial<Record<Sec, Opts>>) {
  const o = Object.fromEntries(SECS.map((s) => [s, (opts?.[s] ?? []).map(([k, v]) => `${k} = ${v}`)]).filter(([, l]) => (l as string[]).length));
  return { nom: p.label, modele: p.model, identifiant: p.username || null, numero: p.number || null, numeroPresente: p.callerId || null,
    serveur: `${p.host}:${p.port}/${p.transport}`, proxy: p.proxy || null, enregistrement: p.register, codecs: p.codecs, ...(Object.keys(o).length ? { avance: o } : {}) };
}
