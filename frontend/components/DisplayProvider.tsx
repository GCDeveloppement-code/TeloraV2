'use client';
// Affichage de la personne, partagé par tous les écrans (connexion comprise).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api } from '@/lib/api';
import { DISPLAY0, DISPLAY_COOKIE, isDisplay, writeDisplay, type Display, type Initial } from '@/lib/display';
import { IconFamily } from './icons';

interface Ctx { d: Display; night: boolean; set: (p: Partial<Display>) => void; reset: () => Display; adopt: (saved: unknown) => void; err: string }
const C = createContext<Ctx | null>(null);
export const useDisplay = () => useContext(C)!;

export function DisplayProvider({ initial, children }: { initial: Initial; children: React.ReactNode }) {
  const [d, setD] = useState(initial.d);
  const [dark, setDark] = useState(initial.night);
  const [err, setErr] = useState('');
  const night = d.mode === 'auto' ? dark : d.mode === 'nuit';
  const cur = useRef(d);
  // Connecté : chaque choix part aussi sur le compte.
  const account = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const m = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => setDark(m.matches);
    on(); m.addEventListener('change', on);
    // Première visite : on suit ce que la personne a déjà demandé à son ordinateur.
    if (!initial.known) {
      const hc = window.matchMedia('(prefers-contrast: more)').matches, calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (hc || calm) { cur.current = { ...cur.current, hc, calm }; setD(cur.current); }
    }
    return () => m.removeEventListener('change', on);
  }, [initial.known]);
  useEffect(() => {
    try { document.cookie = `${DISPLAY_COOKIE}=${writeDisplay(d, night)}; path=/; max-age=31536000; samesite=lax`; } catch { /* cookies refusés */ }
  }, [d, night]);

  const apply = useCallback((n: Display, fade: boolean) => {
    cur.current = n;
    const doc = document as Document & { startViewTransition?: (f: () => void) => { ready?: Promise<unknown> } };
    if (fade && !n.calm && doc.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) doc.startViewTransition(() => flushSync(() => setD(n))).ready?.catch(() => { /* un autre choix a suivi */ });
    else setD(n);
  }, []);
  const set = useCallback((p: Partial<Display>) => {
    if ((Object.keys(p) as (keyof Display)[]).every((k) => cur.current[k] === p[k])) return;
    const n = { ...cur.current, ...p };
    apply(n, 'skin' in p || 'mode' in p);
    if (!account.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => api('/auth/display', { method: 'PUT', body: cur.current }).then(() => setErr(''), (e) => setErr(e.message)), 400);
  }, [apply]);
  const reset = useCallback(() => { const old = cur.current; set(DISPLAY0); return old; }, [set]);
  // À l'ouverture de la session : l'affichage gardé sur le compte l'emporte sur celui du navigateur.
  const adopt = useCallback((saved: unknown) => {
    account.current = true;
    if (isDisplay(saved)) { const { skin, ico, mode, txt, font, hc, air, under, calm, grand, noico } = saved; apply({ skin, ico, mode, txt, font, hc, air, under, calm, grand, noico }, false); }
  }, [apply]);

  const v = useMemo(() => ({ d, night, set, reset, adopt, err }), [d, night, set, reset, adopt, err]);
  return <C.Provider value={v}><IconFamily ico={d.ico}>{children}</IconFamily></C.Provider>;
}
