'use client';
// Pièces communes de l'espace client : messages, dates, fenêtre de confirmation, lecture d'un bloc.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { CalendarClock, ChevronLeft, ChevronRight, Download, Loader2, Search } from '@/components/icons';
import { api } from '@/lib/api';
import type { Ico, Skin } from '@/lib/display';

export const PERIODS = [['today', 'Aujourd’hui'], ['yesterday', 'Hier'], ['7d', '7 jours'], ['30d', '30 jours'], ['13w', '13 semaines']] as const;
type Preset = (typeof PERIODS)[number][0];
// Une durée courante, ou des jours choisis (compris) avec une tranche horaire facultative.
export type Period = { period: Preset } | { period: 'custom'; from: string; to: string; h1?: string; h2?: string };
export const query = (p: Period) => new URLSearchParams(p).toString();
export type Line = { num: string; label: string };
export type Closure = { id: string; label: string; from: string; to: string; now: boolean };
export type State = { open: boolean; line: string; byClosure: boolean; ifClosed: string | null; can: boolean };
export type Perm = 'stats' | 'log' | 'people' | 'miss' | 'open' | 'hours' | 'exc' | 'fwd' | 'vm' | 'phone' | 'look';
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

// ---------- période ----------
const today = () => new Date().toLocaleDateString('sv-SE', PARIS);
const back = (n: number) => new Date(Date.parse(today()) - n * 86400000).toISOString().slice(0, 10);
export function daysOf(p: Period): [string, string] {
  if (p.period === 'custom') return [p.from, p.to];
  return p.period === 'yesterday' ? [back(1), back(1)] : [back({ today: 0, '7d': 6, '30d': 29, '13w': 90 }[p.period]), today()];
}
const HOURS = Array.from({ length: 49 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const hourFr = (h: string) => `${Number(h.slice(0, 2))} h${h.endsWith('30') ? ' 30' : ''}`;
const dayShort = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'short', ...(s.slice(0, 4) !== today().slice(0, 4) && { year: 'numeric' }) });
const nameOf = (p: Extract<Period, { period: 'custom' }>) => `${p.from === p.to ? dayShort(p.from) : `${dayShort(p.from)} au ${dayShort(p.to)}`}${p.h1 ? `, ${hourFr(p.h1)} à ${hourFr(p.h2!)}` : ''}`;

export function PeriodBar({ period, setPeriod, children }: { period: Period; setPeriod: (p: Period) => void; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false), own = period.period === 'custom' ? period : null;
  return (<>
    <div className="esp-pb"><Seg label="Période" items={PERIODS} cur={period.period as Preset} onPick={(v) => { setPeriod({ period: v }); setOpen(false); }} />
      <button type="button" className={`btn esp-pk ${own ? 'on' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}><CalendarClock size={16} />{own ? nameOf(own) : 'Choisir les dates'}</button>{children}</div>
    {open && <Pick period={period} onClose={() => setOpen(false)} onOk={(p) => { setPeriod(p); setOpen(false); }} />}
  </>);
}
function Pick({ period, onOk, onClose }: { period: Period; onOk: (p: Period) => void; onClose: () => void }) {
  const own = period.period === 'custom' ? period : null, [d1, d2] = daysOf(period);
  const [from, setFrom] = useState(d1), [to, setTo] = useState(d2), [h1, setH1] = useState(own?.h1 ?? '00:00'), [h2, setH2] = useState(own?.h2 ?? '24:00');
  const ok = (e: React.FormEvent) => { e.preventDefault(); onOk({ period: 'custom', from, to, ...((h1 !== '00:00' || h2 !== '24:00') && { h1, h2 }) }); };
  return <form className="esp-ed esp-pf" aria-label="Dates et heures" onSubmit={ok} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
    <label className="esp-f"><span>Du</span><input className="in" type="date" required autoFocus max={today()} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
    <label className="esp-f"><span>Au</span><input className="in" type="date" required min={from} max={today()} value={to} onChange={(e) => setTo(e.target.value)} /></label>
    <label className="esp-f"><span>Chaque jour, de</span><select className="in" aria-label="Chaque jour, de" value={h1} onChange={(e) => { const v = e.target.value; setH1(v); if (h2 <= v) setH2('24:00'); }}>{HOURS.slice(0, -1).map((h) => <option key={h} value={h}>{hourFr(h)}</option>)}</select></label>
    <label className="esp-f"><span>à</span><select className="in" aria-label="Chaque jour, jusqu’à" value={h2} onChange={(e) => setH2(e.target.value)}>{HOURS.filter((h) => h > h1).map((h) => <option key={h} value={h}>{hourFr(h)}</option>)}</select></label>
    <div className="esp-acts"><button type="button" className="btn" onClick={onClose}>Annuler</button><button className="btn pri">Afficher</button></div></form>;
}

// ---------- recherche et export ----------
export function Find({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <label className="esp-q"><Search size={16} /><input className="in" type="search" maxLength={60} placeholder={label} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} /></label>;
}
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Sans accents ni majuscules ; un numéro se trouve quelle que soit son écriture (espaces, +33).
export function hit(q: string, ...fields: string[]) {
  const t = plain(q.trim()), n = t.replace(/[ .()-]/g, '').replace(/^(?:\+|00)33/, '0');
  return !t || fields.some((f) => plain(f).includes(t) || (/^\d{2,}$/.test(n) && f.replace(/[ .]/g, '').includes(n)));
}
const cell = (v: string | number) => { const s = String(v), x = /^\s*[=+\-@\t]/.test(s) ? `'${s}` : s; return /[";\r\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
export const fileName = (what: string, p: Period) => `${what}_${[...new Set(daysOf(p))].join('_')}${p.period === 'custom' && p.h1 ? `_${p.h1}-${p.h2}`.replace(/:/g, 'h') : ''}.csv`;
export function download(b: Blob, name: string) {
  const u = URL.createObjectURL(b), a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10_000);
}
export function ExportTable({ what, name, rows }: { what: string; name: string; rows: (string | number)[][] }) {
  const { say } = useContext(Say);
  return <button type="button" className="btn" aria-label={`Exporter ${what}`} disabled={rows.length < 2} onClick={() => { download(new Blob([`\uFEFF${rows.map((r) => `${r.map(cell).join(';')}\r\n`).join('')}`], { type: 'text/csv;charset=utf-8' }), name); say('Export téléchargé'); }}><Download size={15} />Exporter</button>;
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (n: number) => void }) {
  if (pages < 2) return null;
  return <nav className="esp-pg" aria-label="Pages"><button type="button" className="ico" aria-label="Page précédente" disabled={!page} onClick={() => onPage(page - 1)}><ChevronLeft size={18} /></button><span aria-live="polite">Page {page + 1} sur {pages}</span>
    <button type="button" className="ico" aria-label="Page suivante" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}><ChevronRight size={18} /></button></nav>;
}
