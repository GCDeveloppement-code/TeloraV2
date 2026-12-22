import type { Request } from 'express';
export interface AuthUser { id: string; name: string; email: string; kind: 'GC' | 'PARTNER'; partnerId: string | null; sessionId: string; mfaPassed: boolean; display?: unknown; }
export interface AuthRequest extends Request { user: AuthUser }
export const COOKIE = '__Host-telora';
