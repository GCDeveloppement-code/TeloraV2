'use client';
// Petites pièces communes à l'écran Trunk : interrupteur, aide, fiche latérale,
// libellé de champ, voyant d'enregistrement, glisser-déposer.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './features.css';
import { X } from '@/components/icons';
import { Help } from '@/components/Help';
import { askLeave } from '@/components/Ask';
import { useFocusIn } from '@/lib/focus';

export type Tr = any;
export function Q({ t }: { t: string }) { return <Help text={t} size={13} />; }
export function Sw({ on, set, label, disabled }: { on: boolean; set: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" className={`swo ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => set(!on)}><i /></button>;
}
export function Dot({ t }: { t: Tr }) {
  const k = !t.register ? '' : t.recon ? 'wait' : t.status === null ? '' : t.status.registered ? 'ok' : 'off';
  const l = !t.register ? 'Sans enregistrement' : t.recon ? 'Reconnexion…' : t.status === null ? 'Statut inconnu' : t.status.registered ? 'Enregistré' : 'Non enregistré';
  return <span className={`rk-dot ${k}`} title={l} aria-label={l} />;
}
// Liste réordonnable au glisser-déposer.
export function useDrag<T extends string | number>(list: T[], onMove: (l: T[]) => void) {
  const [src, setSrc] = useState<T | null>(null); const [hot, setHot] = useState<T | null>(null);
  return (id: T) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => { setSrc(id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(id)); },
    onDragEnd: () => { setSrc(null); setHot(null); },
    onDragOver: (e: React.DragEvent) => { if (src !== null && src !== id) { e.preventDefault(); setHot(id); } },
    onDragLeave: () => setHot((h) => (h === id ? null : h)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (src === null || src === id) return; const l = list.filter((x) => x !== src); l.splice(l.indexOf(id), 0, src); setSrc(null); setHot(null); onMove(l); },
    cls: `${src === id ? 'dg-src' : ''} ${hot === id ? 'dz-hot' : ''}`,
  });
}
export function Ed({ icon, title, sub, close, children, foot, wide }: { icon: React.ReactNode; title: string; sub?: React.ReactNode; close: () => void; children: React.ReactNode; foot: React.ReactNode; wide?: boolean }) {
  // Volet latéral par-dessus la page : rien ne se déplie dans le contenu.
  const mark = useRef<HTMLSpanElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useFocusIn(box, !!root);
  const dirty = useRef(false), shut = useRef(close); shut.current = close;
  const leave = async () => { if (!dirty.current || await askLeave()) shut.current(); };
  useEffect(() => {
    setRoot((mark.current?.closest('.app') as HTMLElement | null) ?? document.body);
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); leave(); } };
    window.addEventListener('keydown', k);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = prev; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (<><span ref={mark} hidden />{root && createPortal(
    <div className={`edw rk-edw rk-dr ${wide ? 'rk-wide' : ''}`} ref={box} role="dialog" aria-modal="true" aria-label={title}>
      <div className="edbg" onClick={leave} />
      <div className="edp">
        <div className="edh"><span className="ni big">{icon}</span><div className="edtt"><h2>{title}</h2>{sub}</div><button className="ib" onClick={leave} aria-label="Fermer"><X size={16} /></button></div>
        <div className="edb" onInput={() => { dirty.current = true; }}>{children}</div>
        <div className="edf"><div className="edfr">{foot}</div></div>
      </div>
    </div>, root)}</>);
}
export const Lbl = ({ l, q, children, k }: { l: string; q?: string; children: React.ReactNode; k?: string }) => (
  <label className="rk-lbl"><span>{l}{k && <code className="rk-key">{k}</code>}{q && <Q t={q} />}</span>{children}</label>
);
