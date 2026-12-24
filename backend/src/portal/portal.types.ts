import type { AuthUser } from '../auth/auth.types';

// Ce que GC peut ouvrir ou fermer à un client, un par un (onglet Info).
export const PERMS = ['open', 'exc', 'fwd', 'vm', 'miss'] as const;
export type Perm = (typeof PERMS)[number];
export type Perms = Record<Perm, boolean>;
export const ALL_PERMS: Perms = { open: true, exc: true, fwd: true, vm: true, miss: true };
// Une permission absente ou illisible est fermée.
export const readPerms = (v: unknown): Perms => Object.fromEntries(PERMS.map((k) => [k, (v as any)?.[k] === true])) as Perms;

export const PORTAL_COOKIE = '__Host-telora-espace';

const SUFFIX = ' (espace client)';
export const portalActor = (name: string) => `${name}${SUFFIX}`;
export const isPortalActor = (name: string) => name.endsWith(SUFFIX);

export interface PortalClient { id: string; name: string; wazoTenantUuid: string; partner: { name: string; color: string } }
// Le client vient toujours de la session, jamais de la requête.
export interface PortalCtx { sessionId: string; accessId: string; client: PortalClient; perms: Perms; contact: { email: string | null; phone: string | null }; user: AuthUser; ip: string }

export const portalUser = (c: { id: string; name: string }): AuthUser =>
  ({ id: `client:${c.id}`, name: portalActor(c.name), email: '', kind: 'CLIENT', partnerId: null, clientId: c.id, sessionId: '', mfaPassed: false });
