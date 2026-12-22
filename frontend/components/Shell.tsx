'use client';
import { createContext, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { clearCache } from '@/lib/cache';
import { useDisplay } from './DisplayProvider';

export interface Me { id: string; name: string; kind: 'GC' | 'PARTNER'; mfaPassed: boolean; display?: unknown }
export interface Partner { id: string; name: string; color: string; synapseId?: string | null; _count: { clients: number } }

// La session est lue une seule fois, dans la mise en page commune aux écrans :
// passer d'un écran à l'autre ne la relit pas.
const MeCtx = createContext<Me | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const { adopt } = useDisplay();
  useEffect(() => {
    api<Me>('/auth/me').then((m) => { if (!m.mfaPassed) return router.replace('/login?step=code'); adopt(m.display); setMe(m); }).catch(() => router.replace('/login'));
  }, [router, adopt]);
  return <MeCtx.Provider value={me}>{children}</MeCtx.Provider>;
}

export const useMe = () => useContext(MeCtx);

export function useLogout() {
  const router = useRouter();
  return async () => { await api('/auth/logout', { method: 'POST', body: {} }).catch(() => null); clearCache(); router.replace('/login'); };
}

export const initials = (n: string) => n.split(/\s+/).filter((x) => x && !['Dr', 'Me'].includes(x)).map((x) => x.charAt(0)).join('').slice(0, 2).toUpperCase() || '?';
const HUES = 8;
export const hueOf = (n: string) => { let h = 0; for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) % 997; return `h${h % HUES}`; };
