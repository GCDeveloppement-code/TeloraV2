import type { Config } from './config.types';

// Fiche utilisateur : numéro présenté en sortie, e-mail et mobile.
// Wazo (confd, champ outgoing_caller_id de l'utilisateur) :
// - « default » : l'appel présente le numéro de la sortie (caller_id du motif de l'outcall) ;
// - « anonymous » : appel masqué ;
// - un numéro : présenté à la place de celui de la sortie, quand la sortie
//   n'est pas réglée sur « numéro interne » (internal_caller_id).
// Brouillon : un champ absent veut dire « inchangé » (brouillons d'avant cette fiche).
export const CID_DEFAULT = 'default', CID_ANON = 'anonymous';

const strip = (v: string) => v.replace(/[\s.\-()]/g, '');

// Numéro présenté : forme nationale à 10 chiffres pour la France (comme la sortie), +E.164 sinon.
export function normCidValue(v: string | null | undefined): string | null {
  const s = String(v ?? '').trim();
  if (!s || s === CID_DEFAULT) return CID_DEFAULT;
  if (s === CID_ANON) return CID_ANON;
  // Valeur Wazo « "Nom" <numéro> » ou « <numéro> » : seul le numéro compte ici.
  const inner = s.match(/<(\+?[0-9*#]+)>\s*$/)?.[1] ?? s;
  const n = strip(inner);
  const fr = n.startsWith('+33') ? '0' + n.slice(3) : n.startsWith('0033') ? '0' + n.slice(4) : n;
  if (/^0[1-9]\d{8}$/.test(fr)) return fr;
  if (/^\+[1-9]\d{7,14}$/.test(n)) return n;
  return null;
}

export function normMobile(v: string | null | undefined): string | null {
  const n = strip(String(v ?? '').trim());
  if (!n) return '';
  return /^\+?\d{6,15}$/.test(n) ? n : null;
}

export function normEmail(v: string | null | undefined): string | null {
  const s = String(v ?? '').trim();
  if (!s) return '';
  return s.length <= 254 && /^[^\s@"<>,;]+@[^\s@"<>,;]+\.[^\s@"<>,;]{2,}$/.test(s) ? s : null;
}

// Valeur relue dans Wazo, telle que le brouillon la manipule.
export function readCid(v: string | null | undefined): string {
  return normCidValue(v) ?? String(v ?? '').trim();
}

// Erreurs bloquantes avant publication, en français, une par utilisateur concerné.
export function userFieldErrors(D: Config): string[] {
  const out: string[] = [];
  const who = (k: string) => D.uo[k]?.who ?? D.users.find((u) => u.key === k)?.who ?? D.xu.find((x) => x.key === k)?.who ?? 'un utilisateur';
  for (const [k, o] of Object.entries(D.uo ?? {})) {
    if (D.hid.includes(k)) continue;
    if (o.cid !== undefined && normCidValue(o.cid) === null) out.push(`${who(k)} : numéro présenté invalide (10 chiffres, par exemple 02 41 63 55 70)`);
    if (o.email !== undefined && normEmail(o.email) === null) out.push(`${who(k)} : adresse e-mail invalide`);
    if (o.mob !== undefined && normMobile(o.mob) === null) out.push(`${who(k)} : numéro de mobile invalide`);
  }
  return out;
}

export const cidLabel = (v: string) => (v === CID_DEFAULT ? 'numéro principal' : v === CID_ANON ? 'masqué' : v.replace(/^(0\d)(\d{2})(\d{2})(\d{2})(\d{2})$/, '$1 $2 $3 $4 $5'));
