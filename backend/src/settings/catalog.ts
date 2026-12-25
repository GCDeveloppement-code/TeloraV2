// Catalogue des réglages généraux (page Admin) : libellé, bornes, contrôle et valeur d'origine.
// Fonctions pures, testées à part (test/admin.test.js). Un réglage absent d'ici n'est pas modifiable.
import { DEFAULT_NTP, envNtp, NTP_RE } from '../devices/clock';
import { checkEffective, checkRaw, checkValues, DEFAULT_SET } from '../devices/phone-settings';
import { isEmergency } from '../common/emergency';
import { DEFAULT_NUMBERING, contextRanges, type Numbering } from '../config/wazo-ranges';
import { ALL_HOLIDAYS, checkHours, DEFAULT_HOURS, GROUP_STRATS, HOLIDAYS, OVER, QUEUE_STRATS } from '../config/call-defaults';
import { checkTemplates, DEFAULT_TEMPLATES } from '../config/templates';
import { ALERT_KEYS, DEFAULT_ALERTS } from '../ops/ops.service';
import { PRESETS, SAFE_PRESETS } from '../ops/raccordement.rules';
import { BASE_CODECS, CODECS, HOST_RE, MODELS, type ModelDef } from '../ops/trunk.rules';
import { DEF, type NumKey } from './store';
import { type Room, WEBHOOK_RE } from '../alerts/discord';

export type SecKey = 'clients' | 'modeles' | 'appels' | 'operateurs' | 'postes' | 'alertes' | 'securite' | 'liaisons' | 'charge';
export type SettingT = 'int' | 'bool' | 'text' | 'choice' | 'list' | 'secret' | 'json';
export interface SettingDef {
  k: string; sec: SecKey; l: string; t: SettingT; unit?: string; min?: number; max?: number; o?: [string, string][]; q?: string; ph?: string;
  code?: boolean;                 // changement confirmé par un code de double authentification
  env?: () => unknown;            // valeur de la variable d'environnement, undefined si absente
  def: unknown;                   // valeur d'origine
  check: (v: unknown) => unknown; // valeur rangée, ou erreur en clair
}

const bad = (m: string): never => { throw new Error(m); };
const int = (k: NumKey, sec: SecKey, l: string, min: number, max: number, unit: string, q?: string): SettingDef => ({
  k, sec, l, t: 'int', min, max, unit, q, def: DEF[k],
  check: (v) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : bad(`${l} : nombre de ${min} à ${max} attendu`)),
});
const str = (l: string, v: unknown, max = 300) => {
  const s = typeof v === 'string' ? v.trim() : bad(`${l} : texte attendu`);
  // eslint-disable-next-line no-control-regex
  return !s || s.length > max || /[\x00-\x1f\x7f]/.test(s) ? bad(`${l} : 1 à ${max} caractères attendus, sans retour à la ligne`) : s;
};
const envText = (n: string) => () => (process.env[n] ?? '').trim() || undefined;
const listOf = (l: string, allowed: string[], min: number, max = allowed.length) => (v: unknown) => {
  if (!Array.isArray(v) || v.some((x) => !allowed.includes(x)) || new Set(v).size !== v.length) return bad(`${l} : choix inconnu ou en double`);
  return v.length < min || v.length > max ? bad(`${l} : ${min} à ${max} choix attendus`) : [...v];
};

const choice = (k: string, l: string, o: [string, string][], def: string, q?: string): SettingDef => ({
  k, sec: 'appels', l, t: 'choice', o, def, q, check: (v) => (o.some(([x]) => x === v) ? v : bad(`${l} : choix inconnu`)),
});
const room = (r: Room, l: string, q: string): SettingDef => ({
  k: `discord.${r}`, sec: 'liaisons', l, t: 'secret', code: true, def: '', q: `${q} Adresse à copier dans Discord : Modifier le salon, Intégrations, Webhooks.`,
  check: (v) => { const s = str(l, v); return WEBHOOK_RE.test(s) ? s : bad(`${l} : adresse https://discord.com/api/webhooks/… attendue`); },
});
const yes = (l: string) => (v: unknown) => (typeof v === 'boolean' ? v : bad(`${l} : oui ou non attendu`));

// ---------- numérotation ----------
export const NUM_LABEL: Record<keyof Numbering, string> = { user: 'Utilisateurs', group: 'Groupes', queue: 'Files d’attente', conference: 'Conférences' };
export function checkNumbering(v: unknown): Numbering {
  const out = {} as Numbering; const seen: { l: string; a: string; b: string }[] = [];
  for (const [k, l] of Object.entries(NUM_LABEL) as [keyof Numbering, string][]) {
    const r = (v as any)?.[k];
    if (!Array.isArray(r) || r.length !== 2 || r.some((x) => typeof x !== 'string' || !/^[1-9]\d{1,5}$/.test(x))) bad(`${l} : deux numéros de 2 à 6 chiffres attendus, sans 0 au début`);
    const [a, b] = r as [string, string];
    if (a.length !== b.length) bad(`${l} : le premier et le dernier numéro doivent avoir autant de chiffres`);
    if (Number(b) - Number(a) < 9) bad(`${l} : au moins dix numéros attendus`);
    if (Number(b) - Number(a) > 9999) bad(`${l} : dix mille numéros au plus`);
    // Des plages de même longueur ne doivent pas se croiser (sinon un numéro aurait deux rôles).
    const o = seen.find((x) => x.a.length === a.length && Number(x.a) <= Number(b) && Number(a) <= Number(x.b));
    if (o) bad(`${l} : la plage croise celle de « ${o.l} »`);
    seen.push({ l, a, b }); out[k] = [a, b];
  }
  if (contextRanges(out).user_ranges.length === 0 || isEmergency(out.user[0]) && isEmergency(out.user[1])) bad('Utilisateurs : aucun numéro libre dans cette plage');
  return out;
}

// ---------- opérateurs ----------
export type Operator = ModelDef & { id: string };
export const BUILTIN = Object.keys(MODELS);
export function checkOperators(v: unknown): Operator[] {
  if (!Array.isArray(v) || v.length > 30) return bad('Opérateurs : liste de 30 au plus attendue');
  const ids = new Set<string>(), names = new Set<string>();
  const out = v.map((x: any): Operator => {
    const l = str('Nom de l’opérateur', x?.l, 40);
    if (typeof x.id !== 'string' || !/^[a-z0-9-]{2,32}$/.test(x.id) || ids.has(x.id)) bad(`${l} : identifiant invalide ou en double`);
    if (names.has(l.toLowerCase())) bad(`${l} : deux opérateurs portent ce nom`);
    ids.add(x.id); names.add(l.toLowerCase());
    const host = (n: string, y: unknown) => { const s = String(y ?? '').trim().toLowerCase(); return s && !HOST_RE.test(s) ? bad(`${l}, ${n} : nom d’hôte ou adresse IP attendu, sans « sip: » ni port`) : s; };
    if (!Number.isInteger(x.port) || x.port < 1 || x.port > 65535) bad(`${l}, port : 1 à 65535`);
    if (!['udp', 'tcp', 'tls'].includes(x.transport)) bad(`${l}, transport : UDP, TCP ou TLS`);
    if (!['+E164', 'E164', 'national'].includes(x.cidFormat)) bad(`${l}, format du numéro présenté : choix inconnu`);
    if (typeof x.register !== 'boolean') bad(`${l}, enregistrement : oui ou non attendu`);
    return { id: x.id, l, host: host('serveur', x.host), port: x.port, transport: x.transport, domain: host('domaine', x.domain), proxy: host('proxy sortant', x.proxy), backup: host('proxy de secours', x.backup), register: x.register, cidFormat: x.cidFormat };
  });
  const miss = BUILTIN.find((b) => !ids.has(b));
  if (miss) bad(`${MODELS[miss].l} : opérateur d’origine, il ne peut pas être supprimé`);
  return out;
}

// ---------- catalogue ----------
const HOUR = 'h';
export const SETTINGS: SettingDef[] = [
  { k: 'clients.numbering', sec: 'clients', l: 'Numéros internes', t: 'json', def: DEFAULT_NUMBERING, check: checkNumbering, q: 'Pour les clients créés ensuite. Les numéros d’urgence sont retirés tout seuls des plages.' },
  { k: 'clients.outgoing', sec: 'clients', l: 'Appels sortants autorisés', t: 'list', o: PRESETS.filter((p) => SAFE_PRESETS.includes(p.k)).map((p) => [p.k, p.l]), def: SAFE_PRESETS, check: listOf('Appels sortants', SAFE_PRESETS, 0),
    q: 'Pour les clients créés ensuite. Les urgences sont toujours ouvertes. Les surtaxés et le hors Europe s’ouvrent client par client, dans Trunk.' },
  { k: 'clients.templates', sec: 'modeles', l: 'Modèles d’installation', t: 'json', def: DEFAULT_TEMPLATES, check: checkTemplates, q: 'Proposés à la création d’un client. Un client déjà créé ne change pas.' },
  choice('calls.groupStrat', 'Sonnerie d’un groupe', GROUP_STRATS, 'all'),
  int('calls.groupRing', 'appels', 'Durée de sonnerie d’un groupe', 5, 120, 's'),
  choice('calls.queueStrat', 'Répartition d’une file', QUEUE_STRATS, 'long'),
  int('calls.queueMax', 'appels', 'Attente maximale dans une file', 1, 120, 'min'),
  { k: 'calls.queuePos', sec: 'appels', l: 'Annoncer la position dans la file', t: 'bool', def: true, check: yes('Position dans la file') },
  choice('calls.over', 'Sans réponse', OVER, 'vm', 'Destination posée sur un nouveau groupe, une nouvelle file ou un nouveau menu. Sans messagerie générale chez le client, sa première boîte partagée, sinon raccrocher.'),
  { k: 'calls.hours', sec: 'appels', l: 'Horaires types', t: 'json', def: DEFAULT_HOURS, check: checkHours, q: 'Proposés aux clients qui n’ont pas encore d’horaires.' },
  { k: 'calls.holidays', sec: 'appels', l: 'Jours fériés', t: 'list', o: HOLIDAYS, def: ALL_HOLIDAYS, check: listOf('Jours fériés', ALL_HOLIDAYS, 0), q: 'Ajoutés par le bouton des jours fériés dans les horaires. Pâques, l’Ascension et la Pentecôte changent chaque année : Telora signale les horaires restés aux anciennes dates.' },
  { k: 'operators.models', sec: 'operateurs', l: 'Opérateurs', t: 'json', def: BUILTIN.map((id) => ({ id, ...MODELS[id] })), check: checkOperators, q: 'Valeurs proposées à la création d’un trunk. Les trunks déjà créés ne changent pas.' },
  { k: 'operators.codecs', sec: 'operateurs', l: 'Codecs d’un nouveau trunk', t: 'list', o: CODECS.map((c) => [c, c]), def: BASE_CODECS, check: listOf('Codecs', CODECS, 1, 8), q: 'Dans l’ordre de préférence.' },
  { k: 'phones.ntp', sec: 'postes', l: 'Serveur de temps', t: 'text', ph: DEFAULT_NTP, env: () => envNtp() ?? undefined, def: DEFAULT_NTP, q: 'Donné aux postes la nuit suivante, ou tout de suite avec « Mettre les postes à l’heure » chez un client.',
    check: (v) => { const s = str('Serveur de temps', v, 253); return NTP_RE.test(s) ? s : bad('Serveur de temps : nom d’hôte ou adresse IP attendu'); } },
  { k: 'clock.nightly', sec: 'postes', l: 'Tâche de nuit', t: 'bool', env: () => (process.env.TELORA_CLOCK_NIGHTLY === '0' ? false : undefined), def: true, check: yes('Tâche de nuit'),
    q: 'Corrige l’heure des postes et envoie les réglages gardés pour la nuit. Désactivée, ces réglages attendent.' },
  int('clock.hour', 'postes', 'Heure de la tâche de nuit', 0, 6, HOUR, 'Entre minuit et 6 h : un envoi peut couper un appel en cours.'),
  int('phones.reloadMinutes', 'postes', 'Délai avant « Pas rechargé »', 1, 60, 'min', 'Temps laissé à un poste pour relire sa configuration après un envoi.'),
  { k: 'phones.defaults', sec: 'postes', l: 'Réglages de départ des postes', t: 'json', def: { set: DEFAULT_SET, raw: [] }, q: 'Pour les clients créés ensuite. Chaque client puis chaque poste peut les changer.',
    check: (v) => { const x = (v ?? {}) as any; const set = checkValues(x.set ?? {}); checkEffective(set); return { set, raw: checkRaw(x.raw) }; } },
  { k: 'alerts.on', sec: 'alertes', l: 'Alertes actives au départ', t: 'list', o: ALERT_KEYS, def: DEFAULT_ALERTS, check: listOf('Alertes', ALERT_KEYS.map(([k]) => k), 0), q: 'Pour les clients qui n’ont pas choisi leurs alertes.' },
  int('alerts.nightStart', 'alertes', 'Début de la nuit', 0, 23, HOUR), int('alerts.nightEnd', 'alertes', 'Fin de la nuit', 0, 23, HOUR),
  int('alerts.longMinutes', 'alertes', 'Appel long à partir de', 5, 600, 'min'),
  int('load.limit', 'charge', 'Limite à ne pas dépasser', 50, 95, '%', 'Pour le processeur, la mémoire, le disque et le reste. Au-delà, Telora prévient, et la place restante est calculée jusque-là.'),
  int('load.callsPer100', 'charge', 'Appels en même temps', 1, 100, 'pour 100 postes', 'Au moment le plus chargé de la journée.'),
  int('load.linkMbps', 'charge', 'Débit du serveur', 0, 100000, 'Mbit/s', 'Celui de l’offre de l’hébergeur. 0 : non renseigné, le réseau n’est alors compté que si le serveur connaît son débit.'),
  int('auth.sessionHours', 'securite', 'Durée d’une connexion', 1, 24, HOUR, 'Ensuite, il faut se reconnecter. S’applique à la prochaine connexion.'),
  int('auth.idleMinutes', 'securite', 'Déconnexion sans activité', 10, 720, 'min'),
  int('auth.maxFails', 'securite', 'Essais avant blocage', 3, 10, 'essais'), int('auth.lockMinutes', 'securite', 'Durée du blocage', 5, 1440, 'min'),
  int('auth.inviteHours', 'securite', 'Validité d’un lien d’accès', 1, 336, HOUR),
  { k: 'synapse.url', sec: 'liaisons', l: 'Adresse d’une fiche client', t: 'text', ph: 'https://synapse.exemple.fr/clients/{id}', code: true, env: envText('SYNAPSE_CLIENT_URL'), def: '', q: '{id} est remplacé par l’identifiant Synapse du client.',
    check: (v) => { const s = str('Adresse Synapse', v); let u: URL; try { u = new URL(s.replace('{id}', 'x')); } catch { return bad('Adresse Synapse : adresse complète attendue'); } return u.protocol === 'https:' && !u.username && !u.password && s.split('{id}').length === 2 && !u.host.includes('{') && !/^https:\/\/[^/]*\{id\}/.test(s) ? s : bad('Adresse Synapse : https:// et {id} attendus'); } },
  { k: 'synapse.key', sec: 'liaisons', l: 'Clé de service', t: 'secret', code: true, env: envText('SYNAPSE_SYNC_KEY'), def: '', q: 'La même clé doit être posée dans Synapse. La changer coupe la liaison tant que Synapse garde l’ancienne.',
    check: (v) => { const s = str('Clé Synapse', v, 200); return s.length >= 32 && !/\s/.test(s) ? s : bad('Clé Synapse : 32 caractères au moins, sans espace'); } },
  // Le domaine reçoit les clés : seulement chez Yealink.
  { k: 'rps.domain', sec: 'liaisons', l: 'Domaine', t: 'text', ph: 'eu-api.ymcs.yealink.com', code: true, env: envText('RPS_DOMAINE'), def: '',
    check: (v) => { const s = str('Domaine RPS', v, 253).toLowerCase(); return HOST_RE.test(s) && /^[a-z0-9.-]+\.yealink\.com$/.test(s) ? s : bad('Domaine RPS : adresse en .yealink.com attendue, sans https://'); } },
  { k: 'rps.keyId', sec: 'liaisons', l: 'Identifiant de clé', t: 'secret', code: true, env: envText('RPS_AccessKey_ID'), def: '', check: (v) => str('Identifiant de clé', v, 200) },
  { k: 'rps.keySecret', sec: 'liaisons', l: 'Secret', t: 'secret', code: true, env: envText('RPS_AccessKey_Secret'), def: '', check: (v) => str('Secret', v, 400) },
  room('security', 'Salon sécurité', 'Comptes bloqués, force brute, comptes créés ou désactivés, liaisons modifiées.'),
  room('infra', 'Salon infra', 'Wazo ou base qui ne répond plus, disque presque plein, charge trop haute, puis retour à la normale.'),
];
export const settingOf = (k: string) => SETTINGS.find((s) => s.k === k);
