'use client';
// Question avant une action qui ne se rattrape pas : `await ask({ … })` rend vrai ou faux.
// <dialog> natif : focus gardé dedans, page derrière inerte, retour au bouton d'origine.
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from '@/components/icons';
import './ask.css';

interface Q { title: string; text?: string; ok: string; no?: string; danger?: boolean }
let show: ((q: Q, done: (v: boolean) => void) => void) | null = null;
export const ask = (q: Q) => new Promise<boolean>((done) => { if (show) show(q, done); else done(false); });

export const askLeave = () => ask({ title: 'Abandonner la saisie ?', ok: 'Abandonner', no: 'Continuer' });

export function AskHost() {
  const ref = useRef<HTMLDialogElement>(null);
  const [cur, setCur] = useState<{ q: Q; done: (v: boolean) => void } | null>(null);
  useEffect(() => { show = (q, done) => setCur((c) => { c?.done(false); return { q, done }; }); return () => { show = null; }; }, []);
  const end = (v: boolean) => { ref.current?.close(); cur?.done(v); setCur(null); };
  useEffect(() => {
    if (!cur) return;
    if (!ref.current?.open) ref.current?.showModal();
    // Échap ferme la question seule, pas la fenêtre ou la fiche d'où elle vient.
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); end(false); } };
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true);
  }, [cur]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <dialog ref={ref} className="ask" role="alertdialog" aria-labelledby="ask-t" aria-describedby={cur?.q.text ? 'ask-x' : undefined}
      onCancel={(e) => { e.preventDefault(); end(false); }} onClick={(e) => { if (e.target === e.currentTarget) end(false); }}>
      {cur && <div className="askb">
        <h2 id="ask-t">{cur.q.danger && <AlertTriangle size={18} />}{cur.q.title}</h2>
        {cur.q.text && <p id="ask-x">{cur.q.text}</p>}
        <div className="aska"><button type="button" className="btn" autoFocus onClick={() => end(false)}>{cur.q.no ?? 'Annuler'}</button>
          <button type="button" className={`btn pri ${cur.q.danger ? 'dgr' : ''}`} onClick={() => end(true)}>{cur.q.ok}</button></div>
      </div>}
    </dialog>
  );
}
