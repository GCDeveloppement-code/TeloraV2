// Règles du raccordement opérateur, sans accès à Wazo : motifs de numérotation,
// blocage anti-fraude, options SIP. Fonctions pures, testées à part
// (test/raccordement.test.js).
//
// Rappel Asterisk : un motif commence par « _ ». X = 0 à 9, Z = 1 à 9,
// N = 2 à 9, [..] = un chiffre de la liste, « . » = un caractère ou plus,
// « ! » = zéro ou plus. Sans « _ », le numéro est pris tel quel.

export type Risk = 'premium' | 'world';
export interface Pattern { exten: string; strip: number; ext: string }

// Numéros d'urgence : toujours autorisés, jamais retirables.
export const EMERGENCY = ['15', '17', '18', '112', '114', '115', '119', '191', '196', '197'];

// Europe : Union européenne, Suisse, Royaume-Uni, Norvège, Islande, Liechtenstein, Andorre, Monaco.
export const EUROPE: [string, string][] = [
  ['30', 'Grèce'], ['31', 'Pays-Bas'], ['32', 'Belgique'], ['34', 'Espagne'], ['351', 'Portugal'], ['352', 'Luxembourg'], ['353', 'Irlande'],
  ['354', 'Islande'], ['356', 'Malte'], ['357', 'Chypre'], ['358', 'Finlande'], ['359', 'Bulgarie'], ['36', 'Hongrie'], ['370', 'Lituanie'],
  ['371', 'Lettonie'], ['372', 'Estonie'], ['376', 'Andorre'], ['377', 'Monaco'], ['385', 'Croatie'], ['386', 'Slovénie'], ['39', 'Italie'],
  ['40', 'Roumanie'], ['41', 'Suisse'], ['420', 'Tchéquie'], ['421', 'Slovaquie'], ['423', 'Liechtenstein'], ['43', 'Autriche'], ['44', 'Royaume-Uni'],
  ['45', 'Danemark'], ['46', 'Suède'], ['47', 'Norvège'], ['48', 'Pologne'], ['49', 'Allemagne'],
];

// Modèles proposés. `risk` : activation explicite et tracée obligatoire.
export interface Preset { k: string; l: string; d: string; patterns: string[]; risk?: Risk; forced?: boolean; def: boolean }
export const PRESETS: Preset[] = [
  { k: 'urg', l: 'Urgences', d: '15, 17, 18, 112, 114, 115, 119, 191, 196, 197 : toujours autorisés', patterns: EMERGENCY, forced: true, def: true },
  { k: 'fr', l: 'France : fixes et mobiles', d: '01 à 07 et 09', patterns: ['_0[1-7]XXXXXXXX', '_09XXXXXXXX'], def: true },
  { k: 'free', l: 'Numéros gratuits et au prix d’un appel', d: '0800 à 0809', patterns: ['_080XXXXXXX'], def: true },
  { k: 'eu', l: 'International : Europe', d: 'Union européenne, Suisse, Royaume-Uni, Norvège…', patterns: EUROPE.map(([c]) => `_00${c}.`), def: true },
  { k: 'prem', l: 'Numéros spéciaux surtaxés', d: '081 à 089, 3xxx, 118 xxx : cible n° 1 de la fraude', patterns: ['_08[1-9]XXXXXXX', '_3XXX', '_118XXX'], risk: 'premium', def: false },
  // Tout l'international sauf 0033 : sinon « 0033 899… » contournerait le blocage des surtaxés.
  { k: 'world', l: 'International hors Europe', d: 'Tous les pays : à n’ouvrir que sur demande écrite du client', patterns: ['_00[124-9].', '_003[0-24-9].'], risk: 'world', def: false },
];
export const RISK_LABEL: Record<Risk, string> = { premium: 'les numéros surtaxés', world: 'l’international hors Europe' };

// Numéros témoins : un motif qui en laisse passer un seul est classé à risque.
const PREMIUM_SAMPLES = ['0810123456', '0821610000', '0825123456', '0836123456', '0890712345', '0891234567', '0899123456', '3949', '3631', '3990', '118712', '118218', '0033899123456', '0033810123456'];
const WORLD_SAMPLES = ['0012125550100', '0018762345678', '008613812345678', '0074951234567', '00905321234567', '00212612345678', '0021698123456', '00221771234567', '0022507123456',
  '00234803123456', '00255712345678', '0038163123456', '0038761123456', '0035569123456', '0037369123456', '0037529123456', '0038067123456', '0038344123456',
  '0067512345678', '0067612345', '0068712345', '0068987123456', '008812345678', '008821234567', '00960123456', '00961123456', '00971501234567', '00972501234567', '00992123456789'];
export const SAMPLES = { premium: PREMIUM_SAMPLES, world: WORLD_SAMPLES };

// ---------- motifs ----------
const PAT_RE = /^_[0-9*#XxZzNn[\].!-]{1,39}$|^[0-9*#]{1,40}$/; // même règle que wazo-confd
export function validExten(p: string) {
  if (!PAT_RE.test(p)) return false;
  if (!p.startsWith('_')) return true;
  // Crochets équilibrés, non imbriqués, non vides.
  let open = false, inside = 0;
  for (const ch of p.slice(1)) {
    if (ch === '[') { if (open) return false; open = true; inside = 0; }
    else if (ch === ']') { if (!open || inside === 0) return false; open = false; }
    else if (open) { if (!/[0-9-]/.test(ch)) return false; inside++; }
    else if (ch === '-') return false;
  }
  return !open;
}

export function toRegex(p: string): RegExp {
  if (!p.startsWith('_')) return new RegExp(`^${p.replace(/[*#]/g, (c) => `\\${c}`)}$`);
  let re = '';
  const s = p.slice(1);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '[') { const j = s.indexOf(']', i); re += `[${s.slice(i + 1, j)}]`; i = j; }
    else if (c === 'X' || c === 'x') re += '[0-9]';
    else if (c === 'Z' || c === 'z') re += '[1-9]';
    else if (c === 'N' || c === 'n') re += '[2-9]';
    else if (c === '.') re += '[0-9*#]+';
    else if (c === '!') re += '[0-9*#]*';
    else re += c === '*' || c === '#' ? `\\${c}` : c;
  }
  return new RegExp(`^${re}$`);
}
export const matches = (p: string, n: string) => validExten(p) && toRegex(p).test(n);

// Chiffres fixes au début d'un motif (« _0[1-7]… » → « 0 »).
export function literalHead(p: string) { const m = (p.startsWith('_') ? p.slice(1) : p).match(/^[0-9*#]*/); return m ? m[0] : ''; }

// Ce que l'opérateur reçoit : préfixe ajouté + numéro composé moins les chiffres retirés.
export function sent(dialed: string, pt: Pattern) { return (pt.ext || '') + dialed.slice(pt.strip || 0); }

// Un motif laisse-t-il sortir un numéro témoin ? On cherche le numéro composé qui
// donnerait ce témoin chez l'opérateur, avec les seuls chiffres fixes retirés.
export function riskOf(pt: Pattern): Risk[] {
  const out: Risk[] = [];
  const head = literalHead(pt.exten).slice(0, pt.strip || 0);
  for (const r of ['premium', 'world'] as Risk[]) {
    for (const s of SAMPLES[r]) {
      if (pt.ext && !s.startsWith(pt.ext)) continue;
      const dialed = head + s.slice((pt.ext || '').length);
      if (matches(pt.exten, dialed)) { out.push(r); break; }
    }
  }
  return out;
}

// Catégorie à risque d'un numéro composé (sans préfixe de sortie).
export function classify(n: string): Risk[] {
  return PRESETS.filter((p) => p.risk && p.patterns.some((x) => matches(x, n))).map((p) => p.risk!);
}

// Contrôle complet d'un motif saisi à la main.
export function checkPattern(pt: Pattern): string | null {
  if (!validExten(pt.exten)) return `Motif « ${pt.exten} » invalide : chiffres, X, Z, N, [1-5], . ou !, précédé de _ pour un motif`;
  if (!Number.isInteger(pt.strip) || pt.strip < 0 || pt.strip > 10) return `Motif ${pt.exten} : nombre de chiffres à retirer invalide`;
  // On ne retire que des chiffres fixes (préfixe de sortie), sinon le contrôle anti-fraude serait aveugle.
  if (pt.strip > literalHead(pt.exten).length) return `Motif ${pt.exten} : on ne peut retirer que les chiffres fixes du début (ici ${literalHead(pt.exten).length} au plus)`;
  if (pt.ext && !/^[0-9]{1,8}$/.test(pt.ext)) return `Motif ${pt.exten} : le préfixe ajouté ne peut contenir que des chiffres`;
  return null;
}

// Motifs d'un modèle, avec un éventuel préfixe de sortie (« 0 » pour sortir).
export function presetPatterns(k: string, outPrefix = ''): Pattern[] {
  const p = PRESETS.find((x) => x.k === k);
  if (!p) return [];
  if (p.forced || !outPrefix) return p.patterns.map((exten) => ({ exten, strip: 0, ext: '' }));
  return p.patterns.map((exten) => ({ exten: `_${outPrefix}${exten.slice(1)}`, strip: outPrefix.length, ext: '' }));
}

// Retrouve les modèles complets présents dans une liste de motifs (et le préfixe de sortie).
export const OUT_PREFIXES = ['', '0', '00', '9'];
export function detectPresets(list: Pattern[]): { presets: string[]; outPrefix: string; custom: Pattern[] } {
  const has = (w: Pattern) => list.some((x) => x.exten === w.exten && (x.strip || 0) === w.strip && !x.ext);
  let best = { outPrefix: '', presets: [] as string[] };
  for (const op of OUT_PREFIXES) {
    const ps = PRESETS.filter((p) => !p.forced && presetPatterns(p.k, op).every(has)).map((p) => p.k);
    if (ps.length > best.presets.length) best = { outPrefix: op, presets: ps };
  }
  const presets = [...(presetPatterns('urg').every(has) ? ['urg'] : []), ...best.presets];
  const used = new Set(presets.flatMap((k) => presetPatterns(k, best.outPrefix).map((w) => w.exten)));
  return { presets, outPrefix: best.outPrefix, custom: list.filter((x) => !used.has(x.exten)) };
}

// Motif le plus précis pour un numéro, comme Asterisk : position par position,
// le moins de chiffres possibles gagne (fixe, puis [..], N, Z, X, puis . et !).
function weights(p: string): number[] {
  if (!p.startsWith('_')) return [...p].map(() => 1);
  const s = p.slice(1), w: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '[') { const j = s.indexOf(']', i); const body = s.slice(i + 1, j); let n = 0;
      for (let k = 0; k < body.length; k++) { if (body[k + 1] === '-' && body[k + 2]) { n += Number(body[k + 2]) - Number(body[k]) + 1; k += 2; } else n++; }
      w.push(n); i = j; }
    else if (/[Xx]/.test(c)) w.push(10); else if (/[Zz]/.test(c)) w.push(9); else if (/[Nn]/.test(c)) w.push(8);
    else if (c === '.' || c === '!') w.push(100); else w.push(1);
  }
  return w;
}
export function bestMatch<T extends { exten: string }>(list: T[], n: string): T | null {
  const hits = list.filter((x) => matches(x.exten, n));
  hits.sort((a, b) => { const wa = weights(a.exten), wb = weights(b.exten);
    for (let i = 0; i < Math.max(wa.length, wb.length); i++) { const d = (wa[i] ?? 0) - (wb[i] ?? 0); if (d) return d; } return 0; });
  return hits[0] ?? null;
}

// ---------- numéros ----------
// Numéro présenté : 10 chiffres français, rangé en 0XXXXXXXXX.
export function normCid(v?: string | null): string | null {
  const s = (v ?? '').replace(/[\s.\-()]/g, '');
  if (!s) return null;
  const n = s.startsWith('+33') ? '0' + s.slice(3) : s.startsWith('0033') ? '0' + s.slice(4) : s;
  return /^0[1-9]\d{8}$/.test(n) ? n : 'invalide';
}
export const dialable = (v: string) => v.replace(/[\s.\-()]/g, '').replace(/^\+/, '00');

// ---------- options SIP brutes (mode expert) ----------
export const CODECS = ['alaw', 'ulaw', 'g722', 'g729', 'opus'] as const;
export const SECTIONS = ['endpoint', 'aor', 'registration', 'identify'] as const;
export type Section = (typeof SECTIONS)[number];
// Clés gérées par Telora (ou dangereuses) : jamais saisies à la main.
const MANAGED: Record<Section, string[]> = {
  endpoint: ['type', 'auth', 'aors', 'outbound_auth', 'context', 'transport', 'password', 'username'],
  aor: ['type'],
  registration: ['type', 'outbound_auth', 'endpoint', 'password', 'username'],
  identify: ['type', 'endpoint'],
};
export function parseOptions(sec: Section, text: string): { opts: [string, string][]; err: string | null } {
  const opts: [string, string][] = [];
  const lines = (text ?? '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (lines.length > 40) return { opts, err: `Section ${sec} : 40 options au plus` };
  for (const l of lines) {
    const m = l.match(/^([a-z@][a-z0-9_]{0,40})\s*=\s*(.*)$/);
    if (!m) return { opts, err: `Section ${sec} : ligne « ${l.slice(0, 40)} » attendue sous la forme clé = valeur` };
    const [, k, v] = m;
    if (MANAGED[sec].includes(k)) return { opts, err: `Section ${sec} : l’option « ${k} » est gérée par Telora` };
    if (/password|secret/i.test(k)) return { opts, err: `Section ${sec} : pas de mot de passe dans les options brutes` };
    if (!/^[^\r\n;"\\]{0,200}$/.test(v)) return { opts, err: `Section ${sec} : valeur de « ${k} » refusée (pas de ; " \\ ni de retour à la ligne, 200 caractères au plus)` };
    opts.push([k, v.trim()]);
  }
  return { opts, err: null };
}
export const printOptions = (o: [string, string][]) => o.map(([k, v]) => `${k} = ${v}`).join('\n');

// Les options saisies remplacent celles générées de même clé.
export function mergeOptions(gen: [string, string][], extra: [string, string][]) {
  const keys = new Set(extra.map(([k]) => k));
  return [...gen.filter(([k]) => !keys.has(k)), ...extra];
}

// ---------- trunk SIP ----------
export interface TrunkInput {
  label: string; model: 'unyc' | 'orange' | 'generic'; host: string; port: number; transport: 'udp' | 'tcp' | 'tls';
  username?: string; authUser?: string; password?: string; register: boolean; callerId?: string; codecs: string[];
  cidFormat: '+E164' | 'E164' | 'national'; fromUser: boolean; fromDomain?: string; expert?: Partial<Record<Section, string>>;
}
export const HOST_RE = /^(?=.{1,253}$)([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
export const USER_RE = /^[A-Za-z0-9._+-]{1,64}$/;
export const PASS_RE = /^[\x21-\x7e]{8,128}$/; // ASCII imprimable, sans espace
export const LABEL_RE = /^[\p{L}\p{N} ._'()-]{2,64}$/u;

// Contrôles métier (en plus des DTO) : renvoie la première erreur en clair.
export function checkTrunk(t: TrunkInput, creating: boolean): string | null {
  if (!HOST_RE.test(t.host)) return 'Serveur : nom d’hôte ou adresse IP attendu, sans « sip: » ni port';
  if (t.fromDomain && !HOST_RE.test(t.fromDomain)) return 'Domaine SIP : nom d’hôte attendu';
  if (t.register && !t.username) return 'L’enregistrement demande un identifiant';
  if (t.username && !USER_RE.test(t.username)) return 'Identifiant : lettres, chiffres, point, tiret, + ou _';
  if (t.authUser && !USER_RE.test(t.authUser)) return 'Identifiant d’authentification : lettres, chiffres, point, tiret, + ou _';
  if (t.password && /[;"\\]/.test(t.password)) return 'Mot de passe : les caractères ; " et \\ ne passent pas dans la configuration SIP';
  if (t.password && !PASS_RE.test(t.password)) return 'Mot de passe : 8 à 128 caractères, sans espace';
  if (creating && t.username && !t.password) return 'Mot de passe obligatoire à la création';
  if (!t.codecs.length || t.codecs.some((c) => !(CODECS as readonly string[]).includes(c))) return 'Codecs : choisir au moins un codec de la liste';
  if (t.callerId && normCid(t.callerId) === 'invalide') return 'Numéro principal : 10 chiffres attendus, par exemple 02 41 63 55 70';
  for (const s of SECTIONS) { const e = parseOptions(s, t.expert?.[s] ?? '').err; if (e) return e; }
  return null;
}

// Options PJSIP du trunk. Le mot de passe vient de l'écran ou, s'il n'est pas
// changé, de Wazo : il ne passe jamais par le navigateur.
export function buildSip(t: TrunkInput, password: string | null) {
  const tp = t.transport === 'udp' ? '' : `;transport=${t.transport}`;
  const dom = t.fromDomain || t.host;
  const user = t.username || '';
  const auth: [string, string][] = user && password ? [['username', t.authUser || user], ['password', password]] : [];
  const ex = (s: Section) => parseOptions(s, t.expert?.[s] ?? '').opts;
  const endpoint: [string, string][] = mergeOptions([
    ['allow', `!all,${t.codecs.join(',')}`], ['language', 'fr_FR'], ['dtmf_mode', 'rfc4733'], ['direct_media', 'no'],
    ['rtp_symmetric', 'yes'], ['force_rport', 'yes'], ['rewrite_contact', 'yes'], ['from_domain', dom],
    ...(t.fromUser && user ? [['from_user', user] as [string, string]] : []),
    ['send_pai', 'yes'], ['trust_id_outbound', 'yes'], ['send_diversion', 'yes'],
  ], ex('endpoint'));
  const aor = mergeOptions([['contact', `sip:${t.host}:${t.port}${tp}`], ['qualify_frequency', '60']], ex('aor'));
  const identify = mergeOptions([['match', t.host]], ex('identify'));
  const registration = t.register ? mergeOptions([
    ['client_uri', `sip:${user}@${dom}`], ['server_uri', `sip:${t.host}:${t.port}${tp}`], ['contact_user', user],
    ['expiration', '300'], ['line', 'yes'], ['transport', `transport-${t.transport}`],
  ], ex('registration')) : [];
  return {
    endpoint_section_options: endpoint, aor_section_options: aor, identify_section_options: identify,
    registration_section_options: registration, registration_outbound_auth_section_options: t.register ? auth : [],
    outbound_auth_section_options: auth, auth_section_options: [] as [string, string][],
  };
}

// Lecture inverse : ce que l'écran affiche d'un trunk (jamais le mot de passe).
const GEN = { endpoint: ['allow', 'language', 'dtmf_mode', 'direct_media', 'rtp_symmetric', 'force_rport', 'rewrite_contact', 'from_domain', 'from_user', 'send_pai', 'trust_id_outbound', 'send_diversion'],
  aor: ['contact', 'qualify_frequency'], identify: ['match'], registration: ['client_uri', 'server_uri', 'contact_user', 'expiration', 'line', 'transport'] };
export function readSip(ep: any) {
  const get = (o: [string, string][] | undefined, k: string) => (o ?? []).find(([a]) => a === k)?.[1] ?? '';
  const contact = get(ep?.aor_section_options, 'contact') || get(ep?.registration_section_options, 'server_uri');
  const m = String(contact).match(/^sips?:(?:[^@]*@)?([^:;>]+)(?::(\d+))?(?:;transport=(\w+))?/i);
  const oa = ep?.outbound_auth_section_options?.length ? ep.outbound_auth_section_options : ep?.registration_outbound_auth_section_options;
  const authUser = get(oa, 'username');
  const clientUser = String(get(ep?.registration_section_options, 'client_uri')).match(/^sips?:([^@]+)@/)?.[1] ?? '';
  const fromUser = get(ep?.endpoint_section_options, 'from_user');
  const username = fromUser || clientUser || authUser;
  const allow = String(get(ep?.endpoint_section_options, 'allow')).replace(/!all,?/g, '').split(',').map((s) => s.trim()).filter(Boolean);
  const rest = (sec: Section, o: [string, string][] | undefined) => printOptions((o ?? []).filter(([k]) => !GEN[sec].includes(k)));
  const host = m?.[1] ?? '';
  return {
    host, port: Number(m?.[2] ?? 5060), transport: ((m?.[3] ?? 'udp').toLowerCase() as TrunkInput['transport']),
    username, authUser: authUser && authUser !== username ? authUser : '', register: (ep?.registration_section_options ?? []).length > 0,
    hasPassword: !!get(oa, 'password'), codecs: allow, fromUser: !!fromUser, fromDomain: (() => { const d = get(ep?.endpoint_section_options, 'from_domain'); return d && d !== host ? d : ''; })(),
    expert: { endpoint: rest('endpoint', ep?.endpoint_section_options), aor: rest('aor', ep?.aor_section_options), registration: rest('registration', ep?.registration_section_options), identify: rest('identify', ep?.identify_section_options) },
  };
}
// Mot de passe actuel dans Wazo (pour le garder quand il n'est pas changé).
export function currentPassword(ep: any): string | null {
  for (const o of [ep?.outbound_auth_section_options, ep?.registration_outbound_auth_section_options]) {
    const p = (o ?? []).find(([k]: [string]) => k === 'password')?.[1]; if (p) return p;
  }
  return null;
}
