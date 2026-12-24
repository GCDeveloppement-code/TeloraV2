// Droits d'appel d'une personne : quelle règle s'applique quand elle compose un
// numéro. Même ordre que Wazo (wazo-agid, user_set_call_rights) : ses règles à
// elle, puis celles de ses groupes, puis celles de la sortie empruntée. Le premier
// niveau qui a une règle pour ce numéro décide, et « autoriser » l'emporte sur
// « bloquer ». Sans aucune règle, l'appel passe. Fonctions pures, testées seules.
import { checkExternal, matchPattern, pickRoute, type OutRoute } from './forward-rules';

export interface PermRule { id: number; name: string; mode: string; enabled?: boolean; password?: string | null; extensions?: string[]; users?: any[]; groups?: any[]; outcalls?: any[] }
export interface Grp { id?: number; uuid?: string }
export interface Can { k: string; l: string; st: 'ok' | 'pin' | 'no'; why: string }

export const SAMPLES: [string, string, string][] = [
  ['fixe', 'Fixes français', '0140000000'], ['mobile', 'Mobiles français', '0612345678'], ['europe', 'Europe', '+3221234567'],
  ['monde', 'Hors Europe', '+12125551234'], ['surtaxe', 'Numéros surtaxés', '0899123456'],
];

const sameGrp = (a: Grp, b: Grp) => (!!a.uuid && a.uuid === b.uuid) || (a.id != null && a.id === b.id);
export const isDirect = (r: PermRule, uuid: string) => (r.users ?? []).some((u) => u.uuid === uuid);
export const inGroups = (r: PermRule, groups: Grp[]) => (r.groups ?? []).filter((g) => groups.some((x) => sameGrp(x, g)));

// Règle qui décide pour ce numéro, ou null si rien ne le concerne.
export function decide(rules: PermRule[], uuid: string, groups: Grp[], routeId: number | undefined, num: string): { ok: boolean; pin: boolean; by: PermRule } | null {
  const hit = rules.filter((r) => r.enabled !== false && (r.extensions ?? []).some((e) => matchPattern(e, num)));
  const levels = [hit.filter((r) => isDirect(r, uuid)), hit.filter((r) => inGroups(r, groups).length > 0), hit.filter((r) => (r.outcalls ?? []).some((o) => o.id === routeId))];
  for (const l of levels) {
    if (!l.length) continue;
    const yes = l.find((r) => r.mode === 'allow');
    if (yes) return { ok: true, pin: false, by: yes };
    const last = l[l.length - 1];
    return { ok: false, pin: !!last.password, by: last };
  }
  return null;
}

export function canCall(rules: PermRule[], uuid: string, groups: Grp[], routes: OutRoute[], reach: (ctx: string) => boolean | null): Can[] {
  return SAMPLES.map(([k, l, n]) => {
    const r = pickRoute(checkExternal(n).candidates, routes, reach);
    if (!r.ok) return { k, l, st: 'no', why: r.code === 'ctx' ? 'Sortie inaccessible' : 'Aucune sortie' };
    const d = decide(rules, uuid, groups, r.routeId, r.format);
    if (!d || d.ok) return { k, l, st: 'ok', why: d ? d.by.name : '' };
    return { k, l, st: d.pin ? 'pin' : 'no', why: d.by.name };
  });
}
