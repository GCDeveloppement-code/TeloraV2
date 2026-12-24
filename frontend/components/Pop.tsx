'use client';
// Fenêtre flottante accrochée au bouton qui l'a ouverte : elle passe par-dessus la page au
// lieu de pousser le contenu. Le bouton d'origine est celui qui porte aria-expanded="true"
// à côté du repère ; un clic dehors ou Échap le referme en recliquant ce bouton.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { zoomOf } from '@/lib/display';
import { useFocusIn } from '@/lib/focus';

const GAP = 8, EDGE = 12;

function findAnchor(from: HTMLElement | null): HTMLElement | null {
  let el = from;
  for (let i = 0; el && i < 5; i++, el = el.parentElement) {
    const a = el.querySelector<HTMLElement>('[aria-expanded="true"]');
    if (a) return a;
  }
  return null;
}

export function Pop({ children, width = 520, onClose }: { children: ReactNode; width?: number; onClose?: () => void }) {
  const mark = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  // Dans un panneau dédié (data-pop-inline), le sélecteur fait partie du contenu : il reste en place.
  const [inline, setInline] = useState(false);
  const [pos, setPos] = useState<{ l: number; t: number; w: number; mh: number; up: boolean } | null>(null);

  useEffect(() => {
    if (mark.current?.closest('[data-pop-inline]')) { setInline(true); return; }
    setRoot((mark.current?.closest('.app') as HTMLElement | null) ?? document.body);
  }, []);

  useLayoutEffect(() => {
    if (!root) return;
    let raf = 0;
    const place = () => {
      const a = findAnchor(mark.current?.parentElement ?? null);
      const b = box.current;
      if (!a || !b) return;
      const z = zoomOf(a), q = a.getBoundingClientRect();
      const r = { left: q.left / z, top: q.top / z, bottom: q.bottom / z, width: q.width / z };
      const vw = window.innerWidth / z, vh = window.innerHeight / z;
      const w = Math.min(Math.max(width, r.width), vw - EDGE * 2);
      const l = Math.min(Math.max(EDGE, r.left), vw - w - EDGE);
      const h = b.scrollHeight;
      const below = vh - r.bottom - GAP - EDGE, above = r.top - GAP - EDGE;
      const up = h > below && above > below;
      const mh = Math.max(180, up ? above : below);
      const t = up ? Math.max(EDGE, r.top - GAP - Math.min(h, mh)) : r.bottom + GAP;
      setPos((p) => (p && p.l === l && p.t === t && p.w === w && p.mh === mh && p.up === up ? p : { l, t, w, mh, up }));
    };
    const tick = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
    place();
    window.addEventListener('scroll', tick, true);
    window.addEventListener('resize', tick);
    const ro = new ResizeObserver(tick);
    if (box.current) ro.observe(box.current);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', tick, true); window.removeEventListener('resize', tick); ro.disconnect(); };
  }, [root, width]);

  useEffect(() => {
    if (!root) return;
    const close = () => { if (onClose) onClose(); else findAnchor(mark.current?.parentElement ?? null)?.click(); };
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t)) return;
      const a = findAnchor(mark.current?.parentElement ?? null);
      if (a?.contains(t)) return;
      close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      const a = findAnchor(mark.current?.parentElement ?? null);
      close(); a?.focus();
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key, true); };
  }, [root, onClose]);

  // Une fois placée (cachée avant, elle ne peut pas prendre le focus).
  useFocusIn(box, !!root && !!pos);

  if (inline) return <>{children}</>;
  return (
    <>
      <span ref={mark} hidden />
      {root && createPortal(
        <div ref={box} className={`pop ${pos?.up ? 'up' : ''}`} style={pos ? { left: pos.l, top: pos.t, width: pos.w, maxHeight: pos.mh } : { visibility: 'hidden', left: 0, top: 0, width }}>
          {children}
        </div>, root)}
    </>
  );
}
