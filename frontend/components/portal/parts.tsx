'use client';
// Pièces communes de l'espace client : messages, dates, fenêtre de confirmation, lecture d'un bloc.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from '@/components/icons';
import { api } from '@/lib/api';
import type { Ico, Skin } from '@/lib/display';

export const PERIODS = [['today', 'Aujourd’hui'], ['yesterday', 'Hier'], ['7d', '7 jours'], ['30d', '30 jours'], ['13w', '13 semaines']] as const;
export type Period = (typeof PERIODS)[number][0];
export type Line = { num: string; label: string };
export type Closure = { id: string; label: string; from: string; to: string; now: boolean };
export type State = { open: boolean; line: string; byClosure: boolean; ifClosed: string | null; can: boolean };
export type Perm = 'stats' | 'log' | 'people' | 'miss' | 'open' | 'hours' | 'exc' | 'fwd' | 'vm' | 'look';
export type Block = 'tiles' | 'more' | 'chart' | 'heat' | 'back' | 'numbers' | 'queues' | 'team';
export type Look = { skin: Skin; ico: Ico; name: string; home: Block[]; logo: string | null };
export type HomeData = { client: string; partner: { name: string; color: string }; perms: Record<Perm, boolean>; contact: { email: string | null; phone: string | null }; state: State | { error: string } | null; closures: Closure[]; look: Look };

export const Say = createContext<{ say: (t: string) => void; fail: (e: any) => void }>({ say: () => {}, fail: () => {} });
export const PARIS = { timeZone: 'Europe/Paris' } as const;
export const when = (iso: string | number) => {
  const d = new Date(iso), k = (x: Date) => x.toLocaleDateString('sv-SE', PARIS), h = d.toLocaleTimeString('fr-FR', { ...PARIS, hour: '2-digit', minute: '2-digit' });
  const n = Math.round((Date.parse(k(new Date())) - Date.parse(k(d))) / 86400000);
  return `${n === 0 ? 'Aujourd’hui' : n === 1 ? 'Hier' : d.toLocaleDateString('fr-FR', { ...PARIS, weekday: 'long', day: 'numeric', month: 'long' })} à\u00a0${h}`;
};
export const dayFr = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const dur = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}` : `${s} s`);
export const tel = (n: string) => (/^0\d{9}$/.test(n) ? n.replace(/(\d\d)(?=\d)/g, '$1 ') : n);

export const pct = (v: number | null) => (v === null ? '-' : `${Math.round(v * 100)} %`);
export const int = (n: number) => n.toLocaleString('fr-FR');
// Durée courte pour un chiffre : 45 s, 3 min 20, 2 h 05.
export const short = (s: number | null) => (s === null ? '-' : s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${String(s % 60).padStart(2, '0')}` : ''}` : `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}`);
export const lineName = (l: Line) => (l.num ? tel(l.num) : l.label || 'Numéro inconnu');

// Fenêtre de confirmation : Échap, piège à focus et retour au bouton sont ceux du navigateur.
export function Ask({ title, children, ok, busy, onOk, onClose }: { title: string; children?: React.ReactNode; ok: string; busy: boolean; onOk: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="esp-dlg" aria-labelledby="esp-ask" onClose={onClose}><form method="dialog" onSubmit={(e) => { e.preventDefault(); onOk(); }}><h2 id="esp-ask">{title}</h2>{children}
    <div className="esp-acts"><button type="button" className="btn" onClick={() => ref.current?.close()}>Annuler</button><button className="btn pri" disabled={busy}>{ok}</button></div></form></dialog>;
}

export const Wait = ({ children = 'Lecture…' }: { children?: React.ReactNode }) => <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={18} /></span>{children}</p>;

// Lecture d'un bloc, avec reprise possible en cas d'échec. Quand la question change, l'ancienne
// réponse reste affichée, estompée, jusqu'à la nouvelle ; `every` relit tant que la page est visible.
export function useBlock<T>(path: string, every = 0) {
  const { fail } = useContext(Say);
  const [data, setData] = useState<T | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const load = useCallback((quiet = false) => {
    const t = ++turn.current; if (!quiet) { setErr(''); setBusy(true); }
    api<T>(path).then((d) => { if (t === turn.current) { setData(d); setErr(''); setBusy(false); } })
      .catch((e) => { if (t !== turn.current) return; setBusy(false); if (e.status === 401) fail(e); else if (!quiet) { setErr(e.message); setData(null); } });
  }, [path, fail]);
  useEffect(() => { load(); return () => { turn.current++; }; }, [load]);
  useEffect(() => { if (!every) return; const i = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, every); return () => clearInterval(i); }, [every, load]);
  const wait = err ? <div className="esp-oops"><p role="alert">{err}</p><button type="button" className="btn" onClick={() => load()}>Réessayer</button></div> : !data ? <Wait /> : null;
  return { data, setData, wait, busy };
}

export function Card({ title, help, right, children, cls = '' }: { title: string; help?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; cls?: string }) {
  return <section className={`ovp esp-card ${cls}`} aria-label={title}><div className="esp-ct"><h2 className="sub3">{title}{help}</h2>{right}</div>{children}</section>;
}
export function Seg<T extends string>({ label, items, cur, onPick }: { label: string; items: readonly (readonly [T, string])[]; cur: T; onPick: (v: T) => void }) {
  return <span className="seg" role="group" aria-label={label}>{items.map(([v, l]) => <button key={v} type="button" className={v === cur ? 'on' : ''} aria-pressed={v === cur} onClick={() => onPick(v)}>{l}</button>)}</span>;
}
export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (n: number) => void }) {
  if (pages < 2) return null;
  return <nav className="esp-pg" aria-label="Pages"><button type="button" className="ico" aria-label="Page précédente" disabled={!page} onClick={() => onPage(page - 1)}><ChevronLeft size={18} /></button><span aria-live="polite">Page {page + 1} sur {pages}</span>
    <button type="button" className="ico" aria-label="Page suivante" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}><ChevronRight size={18} /></button></nav>;
}
