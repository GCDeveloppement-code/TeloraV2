import type { AuthUser } from '../auth/auth.types';
import type { Look } from './look';

// Ce que GC peut ouvrir ou fermer à un client, un par un (onglet Info).
// people : tout ce qui désigne un salarié (nom, ligne directe, chiffres par personne). Coupé par défaut.
export const PERMS = ['stats', 'log', 'people', 'miss', 'open', 'hours', 'exc', 'fwd', 'vm', 'phone', 'look'] as const;
export type Perm = (typeof PERMS)[number];
export type Perms = Record<Perm, boolean>;
export const ALL_PERMS: Perms = { stats: true, log: true, people: false, miss: true, open: true, hours: true, exc: true, fwd: true, vm: true, phone: true, look: true };
// Une permission absente ou illisible est fermée. Seule exception : les accès créés avant les
// chiffres, le journal, la personnalisation et le choix des sonneries les reçoivent, sans ce qui concerne les salariés ; ceux
// d'avant les horaires les règlent s'ils pouvaient déjà prévoir une fermeture.
export const readPerms = (v: unknown): Perms => {
  const x: any = v && typeof v === 'object' && typeof (v as any).open === 'boolean' ? { stats: true, log: true, look: true, phone: true, hours: (v as any).exc === true, ...v } : v;
  return Object.fromEntries(PERMS.map((k) => [k, x?.[k] === true])) as Perms;
};

export const PORTAL_COOKIE = '__Host-telora-espace';

const SUFFIX = ' (espace client)';
export const portalActor = (name: string) => `${name}${SUFFIX}`;
export const isPortalActor = (name: string) => name.endsWith(SUFFIX);

export interface PortalClient { id: string; name: string; wazoTenantUuid: string; partner: { name: string; color: string } }
// Le client vient toujours de la session, jamais de la requête.
export interface PortalCtx { sessionId: string; accessId: string; client: PortalClient; perms: Perms; contact: { email: string | null; phone: string | null }; look: Look; user: AuthUser; ip: string }

export const portalUser = (c: { id: string; name: string }): AuthUser =>
  ({ id: `client:${c.id}`, name: portalActor(c.name), email: '', kind: 'CLIENT', partnerId: null, clientId: c.id, sessionId: '', mfaPassed: false });
