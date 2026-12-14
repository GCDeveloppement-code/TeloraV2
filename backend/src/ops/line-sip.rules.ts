// Réglages avancés d'une ligne SIP (endpoint PJSIP d'un poste), comme les onglets
// « Advanced » et « Security » d'une extension Yeastar. Fonctions pures, testées
// à part (test/line-sip.test.js).
//
// Liste blanche par section. Absents volontairement : auth (identifiant et mot de
// passe gérés par Wazo), context, set_var, callerid, mailboxes, groupes
// d'interception, contact (routage des appels, donc fraude).
import { badValue, CODECS } from './trunk.rules';

export const LSECS = ['endpoint', 'aor'] as const;
export type LSec = (typeof LSECS)[number];
export type Row = { k: string; v: string };

export const LINE_KEYS: Record<LSec, string[]> = {
  endpoint: ['100rel', 'allow_subscribe', 'allow_transfer', 'asymmetric_rtp_codec', 'bind_rtp_to_media_address', 'callerid_privacy', 'connected_line_method', 'contact_deny',
    'contact_permit', 'cos_audio', 'cos_video', 'deny', 'device_state_busy_at', 'direct_media', 'disable_direct_media_on_nat', 'dtmf_mode', 'fax_detect', 'fax_detect_timeout',
    'force_rport', 'ice_support', 'inband_progress', 'language', 'max_audio_streams', 'max_video_streams', 'media_address', 'media_encryption', 'media_encryption_optimistic',
    'moh_suggest', 'mwi_subscribe_replaces_unsolicited', 'notify_early_inuse_ringing', 'permit', 'preferred_codec_only', 'rewrite_contact', 'rtcp_mux', 'rtp_keepalive',
    'rtp_symmetric', 'rtp_timeout', 'rtp_timeout_hold', 'send_connected_line', 'send_pai', 'send_rpid', 'sub_min_expiry', 't38_udptl', 't38_udptl_ec', 't38_udptl_maxdatagram',
    't38_udptl_nat', 'timers', 'timers_min_se', 'timers_sess_expires', 'tone_zone', 'tos_audio', 'tos_video', 'trust_id_inbound', 'trust_id_outbound', 'use_avpf', 'use_ptime', 'webrtc'],
  aor: ['authenticate_qualify', 'default_expiration', 'max_contacts', 'maximum_expiration', 'minimum_expiration', 'qualify_frequency', 'qualify_timeout', 'remove_existing', 'remove_unavailable'],
};
const INT = new Set(['cos_audio', 'cos_video', 'device_state_busy_at', 'fax_detect_timeout', 'max_audio_streams', 'max_video_streams', 'rtp_keepalive', 'rtp_timeout', 'rtp_timeout_hold',
  'sub_min_expiry', 't38_udptl_maxdatagram', 'timers_min_se', 'timers_sess_expires', 'default_expiration', 'max_contacts', 'maximum_expiration', 'minimum_expiration', 'qualify_frequency', 'qualify_timeout']);
const BOOL = new Set(['allow_subscribe', 'allow_transfer', 'asymmetric_rtp_codec', 'bind_rtp_to_media_address', 'direct_media', 'disable_direct_media_on_nat', 'fax_detect', 'force_rport',
  'ice_support', 'inband_progress', 'media_encryption_optimistic', 'moh_suggest', 'mwi_subscribe_replaces_unsolicited', 'notify_early_inuse_ringing', 'preferred_codec_only', 'rewrite_contact',
  'rtcp_mux', 'rtp_symmetric', 'send_connected_line', 'send_pai', 'send_rpid', 't38_udptl', 't38_udptl_nat', 'trust_id_inbound', 'trust_id_outbound', 'use_avpf', 'use_ptime', 'webrtc',
  'authenticate_qualify', 'remove_existing', 'remove_unavailable']);
const ENUM: Record<string, string[]> = {
  dtmf_mode: ['rfc4733', 'inband', 'info', 'auto', 'auto_info'], media_encryption: ['no', 'sdes', 'dtls'], timers: ['no', 'yes', 'required', 'always', 'forced'],
  '100rel': ['no', 'yes', 'required', 'peer_supported'], t38_udptl_ec: ['none', 'fec', 'redundancy'], connected_line_method: ['invite', 'reinvite', 'update'],
  callerid_privacy: ['allowed', 'allowed_not_screened', 'allowed_passed_screen', 'allowed_failed_screen', 'prohib', 'prohib_not_screened', 'prohib_passed_screen', 'prohib_failed_screen', 'unavailable'],
};
const ACL = new Set(['permit', 'deny', 'contact_permit', 'contact_deny']);
const ACL_RE = /^!?[0-9a-fA-F.:]+(\/[0-9a-fA-F.:]+)?$/;
const YES = new Set(['yes', 'no', 'true', 'false', 'on', 'off', '1', '0']);

export function checkLineOpt(sec: LSec, k: string, v: string): string | null {
  if (!LINE_KEYS[sec].includes(k)) return `Option « ${k} » non autorisée sur une ligne (${sec})`;
  const e = badValue(v); if (e) return `${k} : ${e}`;
  if (!v) return `${k} : valeur attendue`;
  if (INT.has(k) && !/^\d{1,7}$/.test(v)) return `${k} : nombre entier attendu`;
  if (BOOL.has(k) && !YES.has(v.toLowerCase())) return `${k} : yes ou no attendu`;
  if (ENUM[k] && !ENUM[k].includes(v)) return `${k} : ${ENUM[k].join(', ')}`;
  if (ACL.has(k) && !v.split(',').every((x) => ACL_RE.test(x.trim()))) return `${k} : adresses IP ou réseaux (10.0.0.0/8) séparés par des virgules`;
  return null;
}

export function checkLineInput(opts: Partial<Record<LSec, Row[]>> | undefined, codecs: unknown): { opts: Record<LSec, Row[]>; codecs: string[] } {
  const out = { endpoint: [] as Row[], aor: [] as Row[] };
  for (const s of LSECS) {
    const rows = opts?.[s] ?? [];
    if (!Array.isArray(rows) || rows.length > 80) throw new Error(`${s} : 80 options au plus`);
    const seen = new Set<string>();
    for (const r of rows) {
      const k = String(r?.k ?? '').trim(); const v = String(r?.v ?? '').trim();
      if (!k) continue;
      const e = checkLineOpt(s, k, v); if (e) throw new Error(e);
      if (seen.has(k) && !ACL.has(k)) throw new Error(`${k} en double`);
      seen.add(k); out[s].push({ k, v });
    }
  }
  if (!Array.isArray(codecs) || codecs.length > CODECS.length) throw new Error('Codecs : liste attendue');
  const c = codecs.map(String);
  if (c.some((x) => !CODECS.includes(x)) || new Set(c).size !== c.length) throw new Error('Codecs : codec inconnu ou en double');
  return { opts: out, codecs: c };
}

const pairs = (l: unknown): [string, string][] => (Array.isArray(l) ? l.filter((x): x is [string, string] => Array.isArray(x) && x.length === 2).map(([k, v]) => [String(k), String(v)]) : []);
export const parseAllow = (v: string | undefined) => (v ?? '').replace(/!all,?/g, '').split(',').map((x) => x.trim()).filter(Boolean);

// Lecture : options gérées par Telora, options posées hors Telora (affichées en
// lecture seule) et codecs propres à la ligne.
export function readLine(ep: any) {
  const own = { endpoint: [] as Row[], aor: [] as Row[] }; const foreign = { endpoint: [] as Row[], aor: [] as Row[] };
  let codecs: string[] = [];
  for (const s of LSECS) for (const [k, v] of pairs(ep?.[`${s}_section_options`])) {
    if (s === 'endpoint' && k === 'allow') { codecs = parseAllow(v); continue; }
    if (s === 'endpoint' && k === 'disallow') continue;
    (LINE_KEYS[s].includes(k) ? own : foreign)[s].push({ k, v });
  }
  return { own, foreign, codecs };
}

// Valeurs héritées des modèles de la ligne (le dernier modèle l'emporte, comme dans Asterisk).
export function inherited(tpls: any[]) {
  const t = { endpoint: {} as Record<string, string>, aor: {} as Record<string, string> };
  for (const g of tpls) for (const s of LSECS) for (const [k, v] of pairs(g?.[`${s}_section_options`])) t[s][k] = v;
  return { ...t, codecs: parseAllow(t.endpoint.allow) };
}

// Écriture : les options hors liste blanche (posées dans Wazo) restent telles quelles.
export function buildSections(ep: any, opts: Record<LSec, Row[]>, codecs: string[]) {
  const out: Record<string, [string, string][]> = {};
  for (const s of LSECS) {
    const keep = pairs(ep?.[`${s}_section_options`]).filter(([k]) => !LINE_KEYS[s].includes(k) && !(s === 'endpoint' && (k === 'allow' || k === 'disallow')));
    const mine = opts[s].map((r): [string, string] => [r.k, r.v]);
    out[`${s}_section_options`] = [...keep, ...mine, ...(s === 'endpoint' && codecs.length ? [['allow', `!all,${codecs.join(',')}`] as [string, string]] : [])];
  }
  return out;
}
