'use client';
// Petite icône « ? » : l'explication d'une fonction peu évidente, affichée au
// survol, au focus clavier ou au clic, refermée par Échap ou un clic ailleurs.
// La bulle est rendue dans un portail (document.body) et positionnée en
// « fixed » d'après le bouton : elle ne peut plus être coupée par un panneau,
// ni casser la mise en page. Elle bascule haut/bas/gauche/droite pour rester à l'écran.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CircleHelp } from '@/components/icons';
import { zoomOf } from '@/lib/display';

type Side = 'top' | 'bottom';
export type Pos = { top: number; left: number; side: Side; ax: number };
const GAP = 10;
const MARGE = 8;
// Variables du thème (jour/nuit) portées par .app : on les recopie sur la bulle du portail.
const VARS = ['--sf', '--ink', '--line', '--acc', '--mute', '--f'];

export function themeOf(e: Element) {
  const cs = getComputedStyle(e), v: Record<string, string> = {};
  VARS.forEach((k) => { const x = cs.getPropertyValue(k).trim(); if (x) v[k] = x; });
  return v;
}

// Calcule la position d'après l'élément et la taille réelle de la bulle.
export function placeTip(b: Element, t: HTMLElement, align: 'start' | 'center' | 'end', side: Side): Pos {
  // La bulle est hors de .app : elle prend le même agrandissement, posé sur elle.
  const z = zoomOf(b), q = b.getBoundingClientRect();
  const r = { left: q.left / z, right: q.right / z, top: q.top / z, bottom: q.bottom / z, width: q.width / z };
  const w = t.offsetWidth, h = t.offsetHeight;
  const vw = window.innerWidth / z, vh = window.innerHeight / z;
  const cx = r.left + r.width / 2;
  // Côté préféré, puis bascule si ça ne rentre pas.
  let s: Side = side;
  const roomBelow = vh - r.bottom - GAP - MARGE, roomAbove = r.top - GAP - MARGE;
  if (s === 'bottom' && h > roomBelow && roomAbove > roomBelow) s = 'top';
  else if (s === 'top' && h > roomAbove && roomBelow > roomAbove) s = 'bottom';
  let top = s === 'bottom' ? r.bottom + GAP : r.top - GAP - h;
  top = Math.max(MARGE, Math.min(top, vh - h - MARGE));
  // Alignement horizontal préféré, puis recadrage dans l'écran (bascule gauche/droite).
  let left = align === 'start' ? r.left - 6 : align === 'end' ? r.right + 6 - w : cx - w / 2;
  left = Math.max(MARGE, Math.min(left, vw - w - MARGE));
  return { top, left, side: s, ax: Math.max(14, Math.min(cx - left, w - 14)) };
}

export function Help({ text, lines, label = 'Aide', align = 'center', side = 'bottom', size = 15 }: { text?: React.ReactNode; lines?: React.ReactNode[]; label?: string; align?: 'start' | 'center' | 'end'; side?: 'top' | 'bottom'; size?: number }) {
  const [pin, setPin] = useState(false);
  const [hov, setHov] = useState(false);
  const [foc, setFoc] = useState(false);
  const [pos, setPos] = useState<Pos | null>(null);
  const [theme, setTheme] = useState<Record<string, string>>({});
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const shown = pin || hov || foc;
  const close = () => { setPin(false); setHov(false); setFoc(false); };

  const place = useCallback(() => {
    if (btn.current && tip.current) setPos(placeTip(btn.current, tip.current, align, side));
  }, [align, side]);

  useLayoutEffect(() => {
    if (!shown) { setPos(null); return; }
    if (btn.current) {
      setTheme(themeOf(btn.current));
    }
    place();
  }, [shown, place, text, lines]);

  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const out = (e: PointerEvent) => {
      const n = e.target as Node;
      if (btn.current?.contains(n) || tip.current?.contains(n)) return;
      setPin(false);
    };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', out);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', out);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [shown, place]);

  const body = lines && lines.length ? lines.map((l, i) => <span key={i} className="hlpl">{l}</span>) : text;

  if (!body) return null; // jamais de « ? » qui n'affiche rien
  return (
    <span className="hlp" onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)}>
      <button ref={btn} type="button" className={`hlpb ${shown ? 'on' : ''}`} aria-label={label} aria-expanded={shown} aria-describedby={shown ? id : undefined}
        onClick={(e) => { e.stopPropagation(); if (pin) close(); else setPin(true); }}
        onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) setFoc(true); }} onBlur={() => { setFoc(false); setPin(false); }}>
        <CircleHelp size={size} aria-hidden="true" />
      </button>
      {shown && typeof document !== 'undefined' && createPortal(
        <span ref={tip} role="tooltip" id={id} className={`hlpt ${pos ? `hlp-${pos.side}` : ''}`}
          style={{ ...theme, zoom: zoomOf(btn.current), top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden', ['--ax' as string]: `${pos?.ax ?? 20}px` }}
          onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)}>{body}</span>,
        document.body)}
    </span>
  );
}

// Groupe d'appel et file d'attente se ressemblent : la même explication partout où on choisit.
const GRP = <span key="g"><b>Groupe</b> : fait sonner plusieurs postes. Si personne ne répond pendant la durée de sonnerie, l’appel part ailleurs.</span>;
const FILE = <span key="f"><b>File d’attente</b> : l’appelant patiente en musique, plusieurs minutes, jusqu’à ce qu’un agent se libère. Un agent peut se mettre en pause.</span>;
const WHICH = <span key="w"><b>Lequel choisir</b> : un groupe si quelqu’un décroche presque toujours, une file si plusieurs appelants attendent souvent en même temps.</span>;
const BOTH: Record<string, React.ReactNode[]> = { grp: [GRP, FILE, WHICH], files: [FILE, GRP, WHICH] };
export function GrpOrFile({ t }: { t: string }) {
  return BOTH[t] ? <Help size={13} align="start" label="Groupe ou file d’attente ?" lines={BOTH[t]} /> : null;
}
