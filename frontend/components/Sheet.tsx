'use client';
// Volet qui glisse depuis la droite par-dessus la page, pour les formulaires de création et
// de modification : la page derrière ne bouge pas. Échap, la croix ou un clic sur le voile ferment.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from '@/components/icons';

export function Sheet({ title, onClose, children, width = 560 }: { title: ReactNode; onClose: () => void; children: ReactNode; width?: number }) {
  const mark = useRef<HTMLSpanElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [out, setOut] = useState(false);
  const close = useRef(onClose); close.current = onClose;
  const leave = () => { setOut(true); setTimeout(() => close.current(), 220); };

  useEffect(() => { setRoot((mark.current?.closest('.app') as HTMLElement | null) ?? document.body); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); leave(); } };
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
          <aside className="shtp" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} style={{ width: `min(${width}px, 100vw)` }}>
            <header className="shth"><h2>{title}</h2><button className="ico" onClick={leave} aria-label="Fermer"><X size={18} /></button></header>
            <div className="shtb">{children}</div>
          </aside>
        </div>, root)}
    </>
  );
}
