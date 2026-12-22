// Heure des postes : fuseau, heure d'été et serveur NTP, posés par Telora dans la
// configuration wazo-provd propre à chaque poste (« telora-<poste> »).
//
// Pourquoi pas seulement le paramètre générique « timezone » de wazo-provd :
// - Depuis 2025, wazo-provd calcule la règle d'heure d'été à partir des dates de
//   l'année en cours (« 4e dimanche d'octobre » en 2026) au lieu de « dernier
//   dimanche ». Les Yealink et Fanvil changent alors d'heure une semaine trop tôt
//   les années où le mois a cinq dimanches (octobre 2027, mars 2029...).
// - Le greffon Grandstream ne connaît que Europe/Paris.
// Telora écrit donc lui-même la valeur que le greffon met dans le modèle du poste
// (XX_timezone) pour Yealink, Fanvil et Grandstream, avec une règle « dernier
// dimanche » valable toutes les années. Les autres marques reçoivent le paramètre
// générique, traduit par leur greffon.
//
// La valeur est rangée dans la configuration du poste, qui a priorité sur « base »
// et « defaultconfigdevice » (wazo-provd applique les parents puis le poste).

import { stored } from '../settings/store';

type Change = { m: number; w: number; h: number }; // mois, n-ième dimanche (5 = dernier), heure locale
export type Zone = {
  id: string; l: string; off: number; dst: { start: Change; end: Change } | null;
  posix: string; fanvil: string; yealink?: string;
};

const EU = { start: { m: 3, w: 5, h: 2 }, end: { m: 10, w: 5, h: 3 } };
const CET = 'CET-1CEST-2,M3.5.0/02:00:00,M10.5.0/03:00:00';

// Liste fermée : métropole, pays voisins francophones et outre-mer.
export const ZONES: Zone[] = [
  { id: 'Europe/Paris', l: 'France métropolitaine', off: 1, dst: EU, posix: CET, fanvil: 'UTC+1', yealink: 'France(Paris)' },
  { id: 'Europe/Brussels', l: 'Belgique', off: 1, dst: EU, posix: CET, fanvil: 'UTC+1' },
  { id: 'Europe/Luxembourg', l: 'Luxembourg', off: 1, dst: EU, posix: CET, fanvil: 'UTC+1' },
  { id: 'Europe/Zurich', l: 'Suisse', off: 1, dst: EU, posix: CET, fanvil: 'UTC+1' },
  { id: 'Europe/Monaco', l: 'Monaco', off: 1, dst: EU, posix: CET, fanvil: 'UTC+1' },
  { id: 'America/Guadeloupe', l: 'Guadeloupe, Saint-Martin, Saint-Barthélemy', off: -4, dst: null, posix: 'AST4', fanvil: 'UTC-04' },
  { id: 'America/Martinique', l: 'Martinique', off: -4, dst: null, posix: 'AST4', fanvil: 'UTC-04' },
  { id: 'America/Cayenne', l: 'Guyane', off: -3, dst: null, posix: 'GFT3', fanvil: 'UTC-03' },
  { id: 'America/Miquelon', l: 'Saint-Pierre-et-Miquelon', off: -3, dst: { start: { m: 3, w: 2, h: 2 }, end: { m: 11, w: 1, h: 2 } }, posix: 'PMST3PMDT2,M3.2.0/02:00:00,M11.1.0/02:00:00', fanvil: 'UTC-03' },
  { id: 'Indian/Reunion', l: 'La Réunion', off: 4, dst: null, posix: 'RET-4', fanvil: 'UTC+4' },
  { id: 'Indian/Mayotte', l: 'Mayotte', off: 3, dst: null, posix: 'EAT-3', fanvil: 'UTC+3' },
  { id: 'Pacific/Noumea', l: 'Nouvelle-Calédonie', off: 11, dst: null, posix: 'NCT-11', fanvil: 'UTC+11' },
  { id: 'Pacific/Tahiti', l: 'Polynésie française (Tahiti)', off: -10, dst: null, posix: 'TAHT10', fanvil: 'UTC-10' },
];
export const ZONE_IDS = ZONES.map((z) => z.id);
export const DEFAULT_ZONE = ZONES[0];
export const zoneById = (id: unknown) => ZONES.find((z) => z.id === id);
export const zoneOf = (meta: unknown) => zoneById((meta as any)?.timezone) ?? DEFAULT_ZONE;

// Serveur NTP donné aux postes : page Admin, sinon TELORA_NTP_SERVER, sinon le pool français.
// Le serveur Wazo n'est pas un bon choix : il est derrière un NAT et n'ouvre pas le port 123.
export const DEFAULT_NTP = 'fr.pool.ntp.org';
export const NTP_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
export function envNtp(): string | null {
  const v = (process.env.TELORA_NTP_SERVER ?? '').trim();
  return NTP_RE.test(v) ? v : null;
}
export const ntpServer = () => stored<string>('phones.ntp') ?? envNtp() ?? DEFAULT_NTP;
// Tâche de nuit : page Admin, sinon active sauf TELORA_CLOCK_NIGHTLY=0.
export const nightlyOn = () => stored<boolean>('clock.nightly') ?? process.env.TELORA_CLOCK_NIGHTLY !== '0';
export const LOCALE = 'fr_FR';

// Clés de la configuration du poste que Telora gère pour l'heure.
// La langue n'en fait plus partie : elle se règle dans « Réglages des postes » (client ou poste).
export const CLOCK_KEYS = ['timezone', 'XX_timezone', 'ntp_enabled', 'ntp_ip'] as const;

export type Brand = 'yealink' | 'fanvil' | 'grandstream' | 'autre';
export function brandOf(d: { vendor?: string | null; plugin?: string | null; model?: string | null }): Brand {
  const s = `${d.vendor ?? ''} ${d.plugin ?? ''}`.toLowerCase();
  if (s.includes('yealink')) return 'yealink';
  // Anciens Fanvil C58/C62 (greffon 2.3) : autre table de fuseaux, on laisse le greffon traduire.
  if (s.includes('fanvil')) return /fanvil-2\.3/.test(s) ? 'autre' : 'fanvil';
  if (s.includes('grandstream')) return 'grandstream';
  return 'autre';
}

const sign = (h: number) => (h >= 0 ? `+${h}` : `${h}`);

// Yealink : lignes local_time.* (semaine 5 = dernière du mois, jour 7 = dimanche).
export function yealinkTz(z: Zone) {
  const l = [`local_time.time_zone = ${sign(z.off)}`];
  if (z.yealink) l.push(`local_time.time_zone_name = ${z.yealink}`);
  if (!z.dst) l.push('local_time.summer_time = 0');
  else l.push('local_time.summer_time = 1', 'local_time.dst_time_type = 1',
    `local_time.start_time = ${z.dst.start.m}/${z.dst.start.w}/7/${z.dst.start.h}`,
    `local_time.end_time = ${z.dst.end.m}/${z.dst.end.w}/7/${z.dst.end.h}`, 'local_time.offset_time = 60');
  return l.join('\n');
}

// Fanvil : même structure que celle du greffon (fuseau en quarts d'heure, semaine -1 = dernière,
// dimanche = 6 comme le greffon le calcule).
export function fanvilTz(z: Zone) {
  const ch = (c: Change) => ({ month: c.m, hour: c.h, dst_wday: 6, dst_week: c.w === 5 ? -1 : c.w });
  return z.dst
    ? { time_zone: z.off * 4, time_zone_name: z.fanvil, enable_dst: true, dst_min_offset: 60, dst_start: ch(z.dst.start), dst_end: ch(z.dst.end) }
    : { time_zone: z.off * 4, time_zone_name: z.fanvil, enable_dst: false };
}

// Réglages d'heure à mettre dans la configuration d'un poste, selon sa marque.
export function clockRaw(z: Zone, d: { vendor?: string | null; plugin?: string | null }): Record<string, unknown> {
  const raw: Record<string, unknown> = { ntp_enabled: true, ntp_ip: ntpServer() };
  switch (brandOf(d)) {
    // Pas de « timezone » : le greffon remplacerait la valeur par sa règle de l'année en cours.
    case 'yealink': raw.XX_timezone = yealinkTz(z); break;
    case 'fanvil': raw.XX_timezone = fanvilTz(z); break;
    // Le greffon traduit Europe/Paris lui-même ; pour les autres fuseaux, il garde notre valeur (P64).
    case 'grandstream': raw.timezone = z.id; raw.XX_timezone = z.posix; break;
    default: raw.timezone = z.id;
  }
  return raw;
}

// Remplace les réglages d'heure d'une configuration existante, sans toucher au reste
// (mots de passe d'administration notamment).
export function withClock(raw: Record<string, unknown> | null | undefined, clock: Record<string, unknown>) {
  const out: Record<string, unknown> = { ...(raw ?? {}) };
  for (const k of CLOCK_KEYS) delete out[k];
  return { ...out, ...clock };
}

const canon = (v: unknown): string => (v && typeof v === 'object' && !Array.isArray(v)
  ? `{${Object.keys(v as object).sort().map((k) => `${k}:${canon((v as any)[k])}`).join(',')}}`
  : JSON.stringify(v ?? null));
export function sameClock(raw: Record<string, unknown> | null | undefined, clock: Record<string, unknown>) {
  return CLOCK_KEYS.every((k) => canon(raw?.[k]) === canon(clock[k]));
}

// Ce que le poste reçoit, en clair, pour la fiche du poste.
export function describe(z: Zone, d: { vendor?: string | null; plugin?: string | null }) {
  const utc = `UTC${z.off >= 0 ? '+' : '-'}${Math.abs(z.off)}`;
  const nth = (w: number) => (w === 5 ? 'dernier' : ['', 'premier', 'deuxième', 'troisième', 'quatrième'][w]);
  const mois = ['', 'janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const de = (m: number) => (/^[aeiou]/.test(mois[m]) ? `d’${mois[m]}` : `de ${mois[m]}`);
  const dst = z.dst ? `heure d’été du ${nth(z.dst.start.w)} dimanche ${de(z.dst.start.m)} au ${nth(z.dst.end.w)} dimanche ${de(z.dst.end.m)}` : 'pas d’heure d’été';
  const how: Record<Brand, string> = {
    yealink: 'Réglage Yealink écrit par Telora (local_time), valable toutes les années',
    fanvil: 'Réglage Fanvil écrit par Telora (Time_Zone et DST), valable toutes les années',
    grandstream: z.id === 'Europe/Paris' ? 'Fuseau Europe/Paris traduit par le greffon Grandstream (P64)' : `Règle ${z.posix} écrite par Telora (P64)`,
    autre: `Fuseau ${z.id} traduit par le greffon Wazo du poste`,
  };
  return { utc, dst, how: how[brandOf(d)] };
}

// Heure et date à Paris, pour la tâche de nuit, quel que soit le fuseau du serveur.
export function parisNow(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' })
    .formatToParts(d).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  return { hour: Number(p.hour), day: `${p.year}-${p.month}-${p.day}` };
}
