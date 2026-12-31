// Réglages des postes physiques (équivalent de l'onglet « Phone » d'un Yeastar).
// Fonctions pures, testées à part (test/phone-settings.test.js).
//
// Trois étages, du plus simple au plus libre :
// 1. Réglages guidés communs à toutes les marques : paramètres standards de
//    wazo-provd (langue, VLAN, DTMF, SRTP, transport, journal...), traduits par
//    le greffon de chaque marque.
// 2. Réglages guidés Yealink : clés du fichier de configuration Yealink,
//    regroupées dans un texte (X_telora_extra) que le modèle de fichier Telora
//    ajoute en fin de configuration (deploy/wazo-provisioning.sh).
// 3. Paramètres bruts Yealink : clé = valeur libres, avec une liste de clés
//    interdites (compte SIP, serveur de provisioning, firmware, certificats,
//    heure gérée par Telora).
//
// Héritage : défaut Wazo, puis configuration du client (telora-cli-<tenant>),
// puis configuration propre au poste (telora-<poste>). Une valeur vide reprend
// la valeur du niveau au-dessus.
import { HOST_RE } from '../ops/trunk.rules';
import { stored } from '../settings/store';
import { DEFAULT_RING, ringLines, TELORA_RINGS } from './ringtones';
import { isWall, wallLines } from './wallpapers';

// fam : réglage réservé aux téléphones fixes (touches, port PC, écran) ou aux combinés sans fil. Absent : les deux.
export type Family = 'fixe' | 'sansfil';
// wall : fond d'écran, un fichier à la taille de l'écran du poste (choisi dans l'espace client).
export type FieldT = 'sel' | 'bool' | 'int' | 'text' | 'wall';
export type SField = { k: string; l: string; t: FieldT; o?: [string, string][]; min?: number; max?: number; q?: string; y?: string; host?: boolean; fam?: Family };
export type Group = { k: string; l: string; brand?: 'yealink'; fam?: Family; f: SField[] };
export type Values = Record<string, string>;
export type Row = { k: string; v: string };

const yn = (k: string, l: string, q?: string, y?: string): SField => ({ k, l, t: 'bool', q, y });
const sel = (k: string, l: string, o: [string, string][], q?: string, y?: string): SField => ({ k, l, t: 'sel', o, q, y });
const int = (k: string, l: string, min: number, max: number, q?: string): SField => ({ k, l, t: 'int', min, max, q });
const secs = (l: string[]) => l.map((v): [string, string] => [v, Number(v) >= 3600 ? `${Number(v) / 3600} h` : Number(v) >= 60 ? `${Number(v) / 60} min` : `${v} s`]);

export const LOCALES: [string, string][] = [['fr_FR', 'Français'], ['fr_CA', 'Français (Canada)'], ['en_US', 'Anglais'], ['de_DE', 'Allemand'], ['es_ES', 'Espagnol'], ['it_IT', 'Italien'], ['nl_NL', 'Néerlandais']];
export const DEFAULT_LOCALE = 'fr_FR';
// Valeurs par défaut de tout client : posées à la création de sa configuration (ou une
// seule fois sur les anciens clients, sans écraser ce qui a été choisi), puis modifiables.
export const DEFAULT_SET: Record<string, string> = {
  locale: DEFAULT_LOCALE, y_call_waiting: '1', y_call_waiting_tone: '1', y_transfer: '1',
  y_time_format: '1', y_date_format: '3', y_web_lang: 'French', y_tones: 'France', y_ring: DEFAULT_RING,
};
export const DEFAULTS_MARK = 'X_telora_defaults';
// Réglages de départ d'un nouveau client : page Admin, sinon les valeurs d'origine.
export const newClientPhones = (): { set: Values; raw: Row[] } => stored('phones.defaults') ?? { set: DEFAULT_SET, raw: [] };

const fixe = (f: SField): SField => ({ ...f, fam: 'fixe' });

export const GROUPS: Group[] = [
  { k: 'aff', l: 'Langue', f: [sel('locale', 'Langue du poste', LOCALES, 'Langue de l’écran du poste, traduite par le greffon de la marque')] },
  { k: 'net', l: 'Réseau', f: [
    yn('vlan_enabled', 'VLAN'), int('vlan_id', 'VLAN du port réseau', 1, 4094), int('vlan_priority', 'Priorité (802.1p)', 0, 7),
    fixe(int('vlan_pc_port_id', 'VLAN du port PC', 1, 4094, 'VLAN donné à l’ordinateur branché derrière le poste')),
    yn('dns_enabled', 'DNS imposé'), { k: 'dns_ip', l: 'Serveur DNS', t: 'text', host: true }] },
  { k: 'voix', l: 'Voix et sécurité', f: [
    sel('sip_dtmf_mode', 'Mode DTMF', [['RTP-out-of-band', 'RFC 2833 (RFC 4733)'], ['RTP-in-band', 'Dans la voix'], ['SIP-INFO', 'SIP INFO']], 'Doit correspondre au mode DTMF de la ligne SIP'),
    sel('sip_srtp_mode', 'Chiffrement de la voix (SRTP)', [['disabled', 'Désactivé'], ['preferred', 'Si possible'], ['required', 'Obligatoire']], 'La ligne SIP doit aussi accepter le chiffrement (Avancé de la ligne)'),
    sel('sip_transport', 'Transport SIP', [['udp', 'UDP'], ['tcp', 'TCP'], ['tls', 'TLS']], 'TLS demande un transport TLS sur le serveur Wazo'),
    yn('sip_subscribe_mwi', 'Abonnement à la messagerie (voyant)'),
    yn('config_encryption_enabled', 'Fichiers de configuration chiffrés', 'Pris en charge par les greffons Yealink et Fanvil récents')] },
  { k: 'log', l: 'Journal système', f: [
    yn('syslog_enabled', 'Envoyer le journal'), { k: 'syslog_ip', l: 'Serveur syslog', t: 'text', host: true }, int('syslog_port', 'Port', 1, 65535),
    sel('syslog_level', 'Niveau', [['critical', 'Critique'], ['error', 'Erreur'], ['warning', 'Avertissement'], ['info', 'Information'], ['debug', 'Débogage']])] },
  { k: 'yapp', l: 'Appels', brand: 'yealink', f: [
    yn('y_call_waiting', 'Double appel', undefined, 'call_waiting.enable'),
    yn('y_call_waiting_tone', 'Bip du double appel', undefined, 'call_waiting.tone'),
    fixe(yn('y_auto_answer', 'Décroché automatique (ligne 1)', undefined, 'account.1.auto_answer')),
    fixe(yn('y_intercom', 'Accepter l’interphone', 'Décroché automatique des appels d’interphone', 'features.intercom.allow')),
    fixe(sel('y_transfer', 'Transfert par une touche', [['1', 'Supervisé'], ['2', 'Aveugle'], ['0', 'Nouvel appel']], 'Ce que fait une touche de supervision pendant un appel', 'transfer.dsskey_deal_type')),
    yn('y_dtmf_hide', 'Masquer les chiffres tapés en appel', undefined, 'features.dtmf.hide'),
    fixe(yn('y_csta', 'Pilotage par CTI (uaCSTA)', undefined, 'features.csta_control.enable'))] },
  { k: 'yaff', l: 'Écran et voyants', brand: 'yealink', f: [
    fixe(sel('y_time_format', 'Format de l’heure', [['1', '24 h'], ['0', '12 h']], undefined, 'local_time.time_format')),
    fixe(sel('y_date_format', 'Format de la date', [['3', 'JJ/MM/AAAA'], ['1', 'JJ-MMM-AA'], ['2', 'AAAA-MM-JJ'], ['5', 'JJ MMM AAAA'], ['6', 'JJJ JJ MMM'], ['0', 'JJJ MMM JJ'], ['4', 'MM/JJ/AA']], undefined, 'local_time.date_format')),
    fixe(sel('y_backlight', 'Rétroéclairage', [['0', 'Toujours allumé'], ...secs(['15', '30', '60', '120', '300', '600', '1800', '3600', '21600'])], undefined, 'phone_setting.backlight_time')),
    fixe(sel('y_screensaver', 'Économiseur d’écran après', secs(['15', '30', '60', '120', '300', '600', '1800', '3600', '7200', '21600']), undefined, 'screensaver.wait_time')),
    fixe({ k: 'y_wall', l: 'Fond d’écran', t: 'wall', y: 'phone_setting.backgrounds' }),
    sel('y_web_lang', 'Langue de l’interface web', [['French', 'Français'], ['English', 'Anglais'], ['German', 'Allemand'], ['Spanish', 'Espagnol'], ['Italian', 'Italien']], undefined, 'lang.wui'),
    fixe(yn('y_led_vm', 'Voyant pour les messages vocaux', undefined, 'phone_setting.mail_power_led_flash_enable')),
    fixe(yn('y_led_missed', 'Voyant pour les appels manqués', undefined, 'phone_setting.missed_call_power_led_flash.enable'))] },
  { k: 'ysnd', l: 'Sonneries et tonalités', brand: 'yealink', f: [
    fixe(sel('y_ring', 'Sonnerie', [...TELORA_RINGS, ...['1', '2', '3', '4', '5', '6', '7', '8'].map((n): [string, string] => [`Ring${n}.wav`, `Yealink ${n}`]), ['Silent.wav', 'Silencieux']], undefined, 'phone_setting.ring_type')),
    sel('y_tones', 'Tonalités du pays', [['France', 'France'], ['Belgium', 'Belgique'], ['Switzerland', 'Suisse'], ['Great Britain', 'Royaume-Uni'], ['Germany', 'Allemagne'], ['Italy', 'Italie'], ['Spain', 'Espagne'], ['United States', 'États-Unis']], undefined, 'voice.tone.country')] },
  // Clés du guide d'administration Yealink W60P (réglages appliqués à tous les combinés de la borne).
  { k: 'ycomb', l: 'Combinés', brand: 'yealink', fam: 'sansfil', f: [
    yn('y_hs_light', 'Écran allumé hors du chargeur', undefined, 'custom.handset.backlight_out_of_charger.enable'),
    yn('y_hs_keys', 'Bip des touches', undefined, 'custom.handset.keypad_tone.enable'),
    yn('y_hs_confirm', 'Bip de confirmation', 'Réglage enregistré, combiné posé sur son chargeur', 'custom.handset.confirmation_tone.enable'),
    yn('y_hs_battery', 'Bip de batterie faible', undefined, 'custom.handset.low_battery_tone.enable')].map((f): SField => ({ ...f, fam: 'sansfil' })) },
];
export const FIELDS: SField[] = GROUPS.flatMap((g) => g.f);
const BY_KEY = new Map(FIELDS.map((f) => [f.k, f]));
// Paramètres standards de wazo-provd (écrits tels quels dans la configuration).
export const STD_KEYS = FIELDS.filter((f) => !f.y).map((f) => f.k);

// Clés Yealink interdites en paramètres bruts : elles détourneraient le compte SIP,
// le serveur de provisioning, le firmware ou les certificats (fraude), ou
// casseraient l'heure posée par Telora.
export const BLOCKED: [string, string][] = [
  ['account.', 'compte SIP géré par Wazo'], ['static.auto_provision.', 'provisioning géré par Telora'], ['auto_provision.', 'provisioning géré par Telora'],
  ['static.autoprovision.', 'provisioning géré par Telora'], ['static.zero_touch.', 'provisioning géré par Telora'],
  ['static.security.', 'sécurité gérée par Telora'], ['security.', 'sécurité gérée par Telora'], ['static.firmware.', 'firmware'], ['firmware.', 'firmware'],
  ['static.trusted_certificates.', 'certificats'], ['static.server_certificates.', 'certificats'], ['trusted_certificates.', 'certificats'], ['server_certificates.', 'certificats'],
  ['action_url.', 'envoi d’événements vers une adresse externe'], ['features.action_uri', 'envoi d’événements vers une adresse externe'],
  ['local_time.time_zone', 'géré par Heure des postes'], ['local_time.summer_time', 'géré par Heure des postes'], ['local_time.dst_time_type', 'géré par Heure des postes'],
  ['local_time.start_time', 'géré par Heure des postes'], ['local_time.end_time', 'géré par Heure des postes'], ['local_time.offset_time', 'géré par Heure des postes'],
  ['local_time.ntp_server', 'géré par Heure des postes'], ['local_time.time_zone_name', 'géré par Heure des postes'],
];
export const MAX_RAW = 80;
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,119}$/;
const IPV4 = /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/;

export function blockedWhy(k: string): string | null {
  const l = k.toLowerCase();
  return BLOCKED.find(([p]) => l.startsWith(p))?.[1] ?? null;
}

// Valeurs guidées : chaînes, '' = hérité. Renvoie les valeurs gardées (non vides).
export function checkValues(v: Record<string, unknown>): Values {
  const out: Values = {};
  for (const [k, raw] of Object.entries(v ?? {})) {
    const f = BY_KEY.get(k); if (!f) throw new Error(`Réglage inconnu : ${k}`);
    const s = String(raw ?? '').trim(); if (!s) continue;
    if (f.t === 'bool' && s !== '1' && s !== '0') throw new Error(`${f.l} : oui ou non attendu`);
    if (f.t === 'sel' && !f.o!.some(([x]) => x === s)) throw new Error(`${f.l} : valeur non proposée`);
    if (f.t === 'wall' && !isWall(s)) throw new Error(`${f.l} : image inconnue`);
    if (f.t === 'int') { const n = Number(s); if (!/^\d{1,5}$/.test(s) || n < f.min! || n > f.max!) throw new Error(`${f.l} : nombre de ${f.min} à ${f.max} attendu`); }
    if (f.t === 'text') { if (s.length > 253 || !(IPV4.test(s) || (f.host && HOST_RE.test(s)))) throw new Error(`${f.l} : adresse IP ou nom d’hôte attendu`); }
    out[k] = s;
  }
  return out;
}

export function checkRaw(rows: unknown): Row[] {
  if (rows === undefined || rows === null) return [];
  if (!Array.isArray(rows)) throw new Error('Paramètres bruts : liste attendue');
  if (rows.length > MAX_RAW) throw new Error(`Paramètres bruts : ${MAX_RAW} au plus`);
  const out: Row[] = []; const seen = new Set<string>();
  for (const r of rows as any[]) {
    const k = String(r?.k ?? '').trim(); const v = String(r?.v ?? '').trim();
    if (!k && !v) continue;
    if (!KEY_RE.test(k)) throw new Error(`Paramètre brut « ${k.slice(0, 40)} » : lettres, chiffres, point, tiret et souligné seulement`);
    const why = blockedWhy(k); if (why) throw new Error(`Paramètre brut « ${k} » interdit (${why})`);
    if (v.length > 512 || /[\x00-\x1f\x7f]/.test(v)) throw new Error(`Paramètre brut « ${k} » : 512 caractères au plus, sans retour à la ligne`);
    if (seen.has(k.toLowerCase())) throw new Error(`Paramètre brut « ${k} » en double`);
    seen.add(k.toLowerCase()); out.push({ k, v });
  }
  return out;
}

// Cohérence sur les valeurs effectives (niveau au-dessus + ce niveau).
export function checkEffective(eff: Values) {
  if (eff.vlan_enabled === '1' && !eff.vlan_id) throw new Error('VLAN activé : indique le numéro de VLAN');
  if (eff.syslog_enabled === '1' && !eff.syslog_ip) throw new Error('Journal système activé : indique le serveur syslog');
  if (eff.dns_enabled === '1' && !eff.dns_ip) throw new Error('DNS imposé : indique le serveur DNS');
}

// Valeur au format attendu par wazo-provd.
function provdValue(f: SField, s: string): unknown {
  if (f.t === 'bool') return s === '1';
  if (f.t === 'int') return Number(s);
  return s;
}

// Lignes Yealink (guidées puis brutes : la dernière valeur l'emporte dans le fichier).
export function yealinkLines(v: Values, raw: Row[]): string {
  const l: string[] = [];
  for (const f of FIELDS) if (f.y && v[f.k] !== undefined) l.push(...(f.k === 'y_ring' ? ringLines(v[f.k]) : f.k === 'y_wall' ? wallLines(v[f.k]) : []), `${f.y} = ${v[f.k]}`);
  // Sans cette ligne, la borne ne transmet pas ces réglages à ses combinés.
  if (FIELDS.some((f) => f.y?.startsWith('custom.handset.') && v[f.k] !== undefined)) l.unshift('auto_provision.handset_configured.enable = 1');
  for (const r of raw) l.push(`${r.k} = ${r.v}`);
  return l.join('\n');
}

// Clés de la configuration provd posées par les réglages d'un niveau.
export const META = { set: 'X_telora_set', raw: 'X_telora_raw' } as const;
export const EXTRA = { client: 'X_telora_extra_client', device: 'X_telora_extra' } as const;
// Borne DECT : combinés et bases (données), et leurs lignes Yealink déjà écrites (devices/dect.ts).
export const DECT = { data: 'X_telora_dect', cfg: 'X_telora_dect_cfg' } as const;

// Nouvelle configuration brute d'un niveau : on retire tout ce que gèrent les
// réglages (y compris d'anciennes valeurs posées automatiquement, comme la langue
// mise par l'ancienne version de l'heure des postes), puis on pose ce qui est choisi.
// Le reste (mots de passe, heure, réglages posés hors Telora) ne bouge pas.
export function applyLevel(raw: Record<string, unknown> | null | undefined, level: 'client' | 'device', v: Values, rows: Row[]) {
  const out: Record<string, unknown> = { ...(raw ?? {}) };
  for (const k of STD_KEYS) delete out[k];
  delete out[META.set]; delete out[META.raw]; delete out[EXTRA[level]];
  for (const k of STD_KEYS) if (v[k] !== undefined) out[k] = provdValue(BY_KEY.get(k)!, v[k]);
  if (Object.keys(v).length) out[META.set] = { ...v };
  if (rows.length) out[META.raw] = rows.map((r) => [r.k, r.v]);
  // Lignes de la borne DECT d'abord : un paramètre brut posé par un technicien l'emporte.
  const y = [level === 'device' ? String(out[DECT.cfg] ?? '') : '', yealinkLines(v, rows)].filter(Boolean).join('\n');
  if (y) out[EXTRA[level]] = y;
  return out;
}

// Lecture d'un niveau : valeurs guidées et paramètres bruts.
export function readLevel(raw: Record<string, unknown> | null | undefined): { set: Values; raw: Row[] } {
  const s = (raw?.[META.set] ?? {}) as Record<string, unknown>;
  const set: Values = {};
  for (const [k, v] of Object.entries(s)) if (BY_KEY.has(k) && typeof v === 'string') set[k] = v;
  const rows = Array.isArray(raw?.[META.raw]) ? (raw![META.raw] as unknown[]).filter((r): r is [string, string] => Array.isArray(r) && r.length === 2).map(([k, v]) => ({ k: String(k), v: String(v) })) : [];
  return { set, raw: rows };
}

// Différences entre deux niveaux, pour le journal (aucune donnée sensible ici).
export function diff(a: { set: Values; raw: Row[] }, b: { set: Values; raw: Row[] }) {
  const ch: Record<string, [string, string]> = {};
  for (const k of new Set([...Object.keys(a.set), ...Object.keys(b.set)])) if ((a.set[k] ?? '') !== (b.set[k] ?? '')) ch[BY_KEY.get(k)?.l ?? k] = [a.set[k] ?? 'hérité', b.set[k] ?? 'hérité'];
  const ra = new Map(a.raw.map((r) => [r.k, r.v])), rb = new Map(b.raw.map((r) => [r.k, r.v]));
  for (const k of new Set([...ra.keys(), ...rb.keys()])) if ((ra.get(k) ?? '') !== (rb.get(k) ?? '')) ch[k] = [ra.get(k) ?? 'absent', rb.get(k) ?? 'absent'];
  return ch;
}

// Catalogue envoyé à l'interface.
export function catalog() {
  return { groups: GROUPS.map((g) => ({ ...g, f: g.f.map(({ y, host, ...f }) => ({ ...f, ...(y ? { y } : {}) })) })), blocked: BLOCKED.map(([p, why]) => ({ p, why })), maxRaw: MAX_RAW };
}
