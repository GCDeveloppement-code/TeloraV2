'use client';
// Cache des lectures de l'API, partagé entre les écrans : revenir sur une page
// déjà vue l'affiche tout de suite avec ses dernières données, puis la relit en
// arrière-plan. Une lecture en cours n'est jamais lancée deux fois.
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { api } from './api';

export interface Entry<T = unknown> { data?: T; error?: string; status?: number; at: number }
const EMPTY: Entry = { at: 0 };
const store = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
const subs = new Map<string, Set<() => void>>();

const emit = (k: string) => subs.get(k)?.forEach((f) => f());

export function peek<T>(k: string): T | undefined { return store.get(k)?.data as T | undefined; }
export function setData<T>(k: string, data: T) { store.set(k, { data, at: Date.now() }); emit(k); }
export function clearCache() { store.clear(); inflight.clear(); subs.forEach((s) => s.forEach((f) => f())); }

export function load<T>(k: string): Promise<T> {
  const running = inflight.get(k);
  if (running) return running as Promise<T>;
  const p = api<T>(k)
    .then((d) => { setData(k, d); return d; }, (e: any) => {
      store.set(k, { ...store.get(k), error: e.message, status: e.status, at: store.get(k)?.at ?? 0 }); emit(k); throw e;
    })
    .finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

// Lecture d'avance (survol d'un lien) : rien si la donnée a moins de `fresh` ms.
export function prefetch(k: string, fresh = 15000) {
  const e = store.get(k);
  if (!e?.data || Date.now() - e.at > fresh) load(k).catch(() => null);
}

export function useApi<T>(k: string | null, { every = 0, fresh = 1500 }: { every?: number; fresh?: number } = {}) {
  const sub = useCallback((f: () => void) => {
    if (!k) return () => {};
    let s = subs.get(k);
    if (!s) subs.set(k, (s = new Set()));
    s.add(f);
    return () => { s!.delete(f); };
  }, [k]);
  // Côté serveur et pendant l'hydratation : rien (même rendu des deux côtés).
  const e = useSyncExternalStore(sub, () => (k && store.get(k)) || EMPTY, () => EMPTY) as Entry<T>;
  useEffect(() => {
    if (!k) return;
    prefetch(k, fresh);
    if (!every) return;
    const t = setInterval(() => { if (!document.hidden) load(k).catch(() => null); }, every);
    return () => clearInterval(t);
  }, [k, every, fresh]);
  const reload = useCallback(() => (k ? load<T>(k) : Promise.resolve(undefined as T)), [k]);
  return { data: e.data, error: e.data === undefined ? e.error : undefined, status: e.status, reload };
}
