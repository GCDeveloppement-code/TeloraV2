'use client';
// Petite icône « ? » : l'explication d'une fonction peu évidente, affichée au
// survol, au focus clavier ou au clic, refermée par Échap ou un clic ailleurs.
import { useEffect, useId, useRef, useState } from 'react';
import { CircleHelp } from 'lucide-react';

export function Help({ text, label = 'Aide', align = 'center', side = 'bottom', size = 15 }: { text: React.ReactNode; label?: string; align?: 'start' | 'center' | 'end'; side?: 'top' | 'bottom'; size?: number }) {
  const [pin, setPin] = useState(false);
  const [hov, setHov] = useState(false);
  const [foc, setFoc] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  const shown = pin || hov || foc;
  const close = () => { setPin(false); setHov(false); setFoc(false); };

  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const out = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setPin(false); };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', out);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', out); };
  }, [shown]);

  return (
    <span className={`hlp hlp-${align} hlp-${side}`} ref={ref} onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)}>
      <button type="button" className={`hlpb ${shown ? 'on' : ''}`} aria-label={label} aria-describedby={shown ? id : undefined}
        onClick={(e) => { e.stopPropagation(); if (pin) close(); else setPin(true); }}
        onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) setFoc(true); }} onBlur={() => { setFoc(false); setPin(false); }}>
        <CircleHelp size={size} aria-hidden="true" />
      </button>
      {shown && <span role="tooltip" id={id} className="hlpt">{text}</span>}
    </span>
  );
}
