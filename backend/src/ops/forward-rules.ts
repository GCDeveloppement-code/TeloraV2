// Règles des renvois vers un numéro externe : validation stricte du format,
// garde-fous contre la fraude (numéros surtaxés, destinations exotiques) et
// choix du format qui passera réellement par une sortie (outcall) de Wazo.
// Fonctions pures, sans Nest ni Wazo : testées seules (test/forwards.test.js).

export type Verdict = 'ok' | 'confirm' | 'refused';
export interface NumberCheck {
  status: Verdict;
  msg: string;            // explication affichée telle quelle à l'écran
  display: string;        // forme lisible : 06 12 34 56 78, +44 207 946 0958
  candidates: string[];   // formats à essayer contre les motifs des sorties, du plus courant au moins courant
  kind: 'fr' | 'intl' | null;
}

// Règle affichée à l'écran : une seule source, reprise par l'interface.
export const FRAUD_RULES = [
  'Acceptés : numéros français et européens courants.',
  'Refusés : urgences, 08 9x, 3xxx, 118 xxx, 10xx, +870, +881, +882, +883, +979.',
  'À valider : 08 1x, 08 2x, plages majorées européennes, hors Europe.',
  'Chaque renvoi est tracé dans le journal.',
];

const EMERGENCY = new Set(['15', '17', '18', '112', '114', '115', '119', '191', '196', '197']);
// Indicatifs pays sur deux chiffres (UIT E.164). 1 et 7 sur un chiffre, les autres sur trois.
const CC2 = new Set(['20', '27', '30', '31', '32', '33', '34', '36', '39', '40', '41', '43', '44', '45', '46', '47', '48', '49', '51', '52', '53', '54', '55', '56', '57', '58',
  '60', '61', '62', '63', '64', '65', '66', '81', '82', '84', '86', '90', '91', '92', '93', '94', '95', '98']);
// Europe proche : acceptée sans validation.
const SAFE_CC = new Set(['30', '31', '32', '34', '36', '39', '40', '41', '43', '44', '45', '46', '47', '48', '49', '351', '352', '353', '354', '356', '357', '358', '359',
  '370', '371', '372', '376', '377', '385', '386', '420', '421', '423']);
// Toujours refusés : satellites, réseaux internationaux, services internationaux à tarif majoré.
const BANNED_CC = ['870', '881', '882', '883', '979', '991', '888', '800', '808'];
// Plages majorées connues chez nos voisins (indicatif + début du numéro).
const PREMIUM_INTL = ['449', '4487', '4470', '49900', '49137', '49118', '3290', '3270', '4190', '34803', '34806', '34807', '34905', '34907', '3989', '3190', '439', '35290'];
// Départements d'outre-mer : indicatif propre, mais numérotation française à 10 chiffres.
const DOM_CC = new Set(['262', '590', '594', '596']);

const group2 = (n: string) => n.replace(/(\d{2})(?=\d)/g, '$1 ');
// Par trois, sans laisser un chiffre seul à la fin : 268 123 45 67.
const group3 = (n: string) => (n.length > 4 && n.length % 3 === 1 ? `${n.slice(0, -4).replace(/(\d{3})(?=\d)/g, '$1 ')} ${n.slice(-4, -2)} ${n.slice(-2)}` : n.replace(/(\d{3})(?=\d)/g, '$1 '));
const refuse = (msg: string): NumberCheck => ({ status: 'refused', msg, display: '', candidates: [], kind: null });

function french(n9: string): NumberCheck {
  const nat = `0${n9}`; const display = group2(nat);
  const candidates = [nat, `+33${n9}`, `0033${n9}`];
  const base = { display, candidates, kind: 'fr' as const };
  if (/^89/.test(n9)) return { ...base, status: 'refused', msg: 'Numéro surtaxé (08 9x) : refusé.' };
  if (/^8[12]/.test(n9)) return { ...base, status: 'confirm', msg: 'Tarif majoré (08 1x, 08 2x) : à valider.' };
  if (/^8[3-8]/.test(n9)) return { ...base, status: 'confirm', msg: 'Numéro spécial 08 : à valider.' };
  return { ...base, status: 'ok', msg: /^[67]/.test(n9) ? 'Mobile français' : /^80/.test(n9) ? 'Numéro gratuit' : 'Numéro français' };
}

// Vérifie un numéro externe saisi à la main. Les numéros internes (postes,
// groupes) sont reconnus avant, par le service, à partir de Wazo.
export function checkExternal(raw: string): NumberCheck {
  const s = String(raw ?? '').trim();
  if (!s) return refuse('Saisis un numéro.');
  if (s.length > 32 || !/^\+?[0-9 .()\-/]+$/.test(s)) return refuse('Chiffres, espaces et + au début seulement.');
  let d = s.replace(/[ .()\-/]/g, '');
  if (d.startsWith('00')) d = `+${d.slice(2)}`;
  if (d.startsWith('+')) {
    const n = d.slice(1);
    if (!/^[1-9]\d+$/.test(n)) return refuse('Numéro international mal formé.');
    if (n.startsWith('33')) {
      const rest = n.slice(2).replace(/^0/, '');
      if (!/^[1-9]\d{8}$/.test(rest)) return refuse('Numéro français incomplet.');
      return french(rest);
    }
    const cc = n[0] === '1' || n[0] === '7' ? n[0] : CC2.has(n.slice(0, 2)) ? n.slice(0, 2) : n.slice(0, 3);
    const sub = n.slice(cc.length);
    if (DOM_CC.has(cc) && /^\d{9}$/.test(sub)) return french(sub);
    if (n.length < 8 || n.length > 15) return refuse('Numéro international : 8 à 15 chiffres.');
    const display = `+${cc} ${group3(sub)}`;
    const candidates = [`00${n}`, `+${n}`, n];
    if (BANNED_CC.some((b) => n.startsWith(b))) return { status: 'refused', msg: `Indicatif +${cc} : refusé.`, display, candidates, kind: 'intl' };
    if (PREMIUM_INTL.some((p) => n.startsWith(p))) return { status: 'confirm', msg: `Tarif majoré (+${cc}) : à valider.`, display, candidates, kind: 'intl' };
    if (SAFE_CC.has(cc)) return { status: 'ok', msg: 'Numéro européen', display, candidates, kind: 'intl' };
    return { status: 'confirm', msg: `Hors Europe (+${cc}) : à valider.`, display, candidates, kind: 'intl' };
  }
  if (!/^\d+$/.test(d)) return refuse('Numéro mal formé.');
  if (d.startsWith('0')) {
    if (!/^0[1-9]\d{8}$/.test(d)) return refuse('Numéro français : 10 chiffres commençant par 0.');
    return french(d.slice(1));
  }
  // Numéros courts (aucun poste ni groupe du client ne porte ce numéro).
  if (EMERGENCY.has(d) || /^116\d{3}$/.test(d)) return refuse('Numéro d’urgence : refusé.');
  if (/^118\d{3}$/.test(d)) return refuse('Renseignements 118 : refusé.');
  if (/^3\d{3}$/.test(d)) return refuse('Numéro court 3xxx : refusé.');
  if (/^10\d{2}$/.test(d)) return refuse('Numéro court 10xx : refusé.');
  return refuse('Numéro inconnu chez ce client.');
}

// Motif de numérotation Asterisk (_0XXXXXXXXX, _00., _+[1-9]!, 112) comparé à un numéro.
export function matchPattern(pattern: string, num: string): boolean {
  if (!pattern) return false;
  if (!pattern.startsWith('_')) return pattern === num;
  const p = pattern.slice(1); let re = '';
  for (let i = 0; i < p.length; i++) {
    const ch = p[i], up = ch.toUpperCase();
    if (up === 'X') re += '[0-9]';
    else if (up === 'Z') re += '[1-9]';
    else if (up === 'N') re += '[2-9]';
    else if (ch === '.') re += '.+';
    else if (ch === '!') re += '.*';
    else if (ch === '[') { const j = p.indexOf(']', i); if (j < 0) return false; re += `[${p.slice(i + 1, j).replace(/[\\\]^]/g, '\\$&')}]`; i = j; }
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  try { return new RegExp(`^${re}$`).test(num); } catch { return false; }
}

export interface OutRoute { id: number; name: string; enabled: boolean; trunks: number; patterns: { exten: string; context: string }[] }
export interface RouteCheck { ok: boolean; code: 'ok' | 'none' | 'notrunk' | 'nomatch' | 'ctx'; msg: string | null; format: string; route: string | null; routeId?: number; outCtx: string | null }
export const NO_EXIT = 'Ce renvoi ne pourra pas aboutir : aucune sortie opérateur configurée pour ce client.';

// Cherche une sortie active, avec au moins un trunk, dont un motif couvre l'un
// des formats du numéro, et joignable depuis le contexte de la personne.
// reachable(ctx) : true, false, ou null si Wazo ne dit pas quels contextes sont inclus.
export function pickRoute(candidates: string[], routes: OutRoute[], reachable: (outCtx: string) => boolean | null): RouteCheck {
  const fallback = candidates[0] ?? '';
  if (routes.length === 0) return { ok: false, code: 'none', msg: NO_EXIT, format: fallback, route: null, outCtx: null };
  const live = routes.filter((r) => r.enabled && r.trunks > 0);
  if (live.length === 0) return { ok: false, code: 'notrunk', msg: 'Ce renvoi ne pourra pas aboutir : aucune sortie opérateur active.', format: fallback, route: null, outCtx: null };
  let blocked: RouteCheck | null = null;
  for (const f of candidates) for (const r of live) for (const p of r.patterns) {
    if (!matchPattern(p.exten, f)) continue;
    const reach = reachable(p.context);
    if (reach === false) { blocked ??= { ok: false, code: 'ctx', msg: `Ce renvoi ne pourra pas aboutir : sortie « ${r.name} » inaccessible aux postes.`, format: f, route: r.name, outCtx: p.context }; continue; }
    return { ok: true, code: 'ok', msg: null, format: f, route: r.name, routeId: r.id, outCtx: p.context };
  }
  if (blocked) return blocked;
  return { ok: false, code: 'nomatch', msg: 'Ce renvoi ne pourra pas aboutir : aucune sortie ne couvre ce numéro.', format: fallback, route: null, outCtx: null };
}
