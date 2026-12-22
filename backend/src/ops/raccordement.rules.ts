// Règles du raccordement, sans accès à Wazo : motifs de numérotation et
// blocage anti-fraude (les trunks SIP sont dans trunk.rules.ts). Fonctions pures, testées à part
// (test/raccordement.test.js).
//
// Rappel Asterisk : un motif commence par « _ ». X = 0 à 9, Z = 1 à 9,
// N = 2 à 9, [..] = un chiffre de la liste, « . » = un caractère ou plus,
// « ! » = zéro ou plus. Sans « _ », le numéro est pris tel quel.

import { stored } from '../settings/store';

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
// Destinations ouvertes à un nouveau client (en plus des urgences) : page Admin, sinon les modèles
// sans risque. Les surtaxés et le hors Europe s'ouvrent client par client, avec un motif.
export const SAFE_PRESETS = PRESETS.filter((p) => !p.risk && !p.forced).map((p) => p.k);
export const newClientPresets = (): string[] => (stored<string[]>('clients.outgoing') ?? SAFE_PRESETS).filter((k) => SAFE_PRESETS.includes(k));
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

