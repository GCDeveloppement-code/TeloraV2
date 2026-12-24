'use client';
// Volet qui glisse depuis la droite par-dessus la page, pour les formulaires de création et
// de modification : la page derrière ne bouge pas. Échap, la croix ou un clic sur le voile ferment ;
// si une saisie est commencée, la question est posée d'abord.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { askLeave } from '@/components/Ask';
import { X } from '@/components/icons';
import { useFocusIn } from '@/lib/focus';

export function Sheet({ title, onClose, children, width = 560 }: { title: ReactNode; onClose: () => void; children: ReactNode; width?: number }) {
  const mark = useRef<HTMLSpanElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [out, setOut] = useState(false);
  const close = useRef(onClose); close.current = onClose;
  const box = useRef<HTMLElement>(null);
  // Une saisie commencée n'est pas perdue par un clic à côté.
  const dirty = useRef(false);
  const leave = async () => {
    if (dirty.current && !await askLeave()) return;
    setOut(true); setTimeout(() => close.current(), 220);
  };
  useFocusIn(box, !!root);

  useEffect(() => { setRoot((mark.current?.closest('.app') as HTMLElement | null) ?? document.body); }, []);
  useEffect(() => {
    // preventDefault : sinon le même Échap refermerait aussitôt la question qui s'ouvre.
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); leave(); } };
    document.addEventListener('keydown', k, true);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', k, true); document.body.style.overflow = prev; };
  }, []);

  return (
    <>
      <span ref={mark} hidden />
      {root && createPortal(
        <div className={`sht ${out ? 'out' : ''}`}>
          <div className="shtbg" onClick={leave} />
          <aside ref={box} className="shtp" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} style={{ width: `min(${width}px, 100vw)` }}>
            <header className="shth"><h2>{title}</h2><button className="ico" onClick={leave} aria-label="Fermer"><X size={18} /></button></header>
            <div className="shtb" onInput={() => { dirty.current = true; }}>{children}</div>
          </aside>
        </div>, root)}
    </>
  );
}
