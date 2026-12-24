import type { Request } from 'express';
// CLIENT : le client final, depuis son espace (src/portal). Il n'a pas de compte et ne passe jamais par SessionGuard.
export interface AuthUser { id: string; name: string; email: string; kind: 'GC' | 'PARTNER' | 'CLIENT'; partnerId: string | null; clientId?: string; sessionId: string; mfaPassed: boolean; display?: unknown; }
export interface AuthRequest extends Request { user: AuthUser }
export const COOKIE = '__Host-telora';
