'use client';
// Palette « Aller à » (Ctrl K) : un seul champ pour sauter vers un client,
// une partie d'une fiche ou un poste. Clavier d'abord : flèches, Entrée, Échap.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from '@/components/icons';
import { useFocusIn } from '@/lib/focus';

export interface CmdItem { kind: string; t: string; s?: string; go: () => void }

const norm = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Ouvre la palette avec Ctrl K (ou Cmd K sur Mac), où que soit le focus.
export function useCmdK(open: () => void) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [open]);
}

export function CmdButton({ onClick }: { onClick: () => void }) {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <button type="button" className="cmdb" onClick={onClick}>
      <Search size={15} aria-hidden="true" /><span>Aller à…</span><kbd className="mono">{mac ? '⌘ K' : 'Ctrl K'}</kbd>
    </button>
  );
}

export function CmdPalette({ open, onClose, items, placeholder = 'Client, partie, poste…' }: { open: boolean; onClose: () => void; items: CmdItem[]; placeholder?: string }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useFocusIn(box, open);

  useEffect(() => { if (open) { setQ(''); setI(0); setTimeout(() => input.current?.focus(), 0); } }, [open]);

  const found = useMemo(() => {
    const n = norm(q);
    const words = n.split(' ').filter(Boolean);
    const r = !words.length ? items : items.filter((it) => { const h = norm(`${it.t} ${it.s ?? ''} ${it.kind}`); return words.every((w) => h.includes(w)); });
    return r.slice(0, 40);
  }, [q, items]);

  useEffect(() => { setI(0); }, [q]);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' }); }, [i]);

  if (!open) return null;
  const pick = (it?: CmdItem) => { if (!it) return; onClose(); it.go(); };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(x + 1, found.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(found[i]); }
  };

  return (
    <div className="cmdo" onMouseDown={onClose}>
      <div ref={box} className="cmdp" role="dialog" aria-modal="true" aria-label="Aller à" onMouseDown={(e) => e.stopPropagation()} onKeyDown={key}>
        <label className="cmdi">
          <Search size={18} aria-hidden="true" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label="Rechercher" role="combobox" aria-expanded="true" aria-controls="cmd-list" aria-activedescendant={found[i] ? `cmd-${i}` : undefined} />
          <kbd className="mono">Échap</kbd>
        </label>
        <div className="cmdl" id="cmd-list" role="listbox" ref={list}>
          {found.length === 0 && <p className="cmde">Rien ne correspond à « {q} ».</p>}
          {found.map((it, k) => (
            <button key={`${it.kind}-${it.t}-${k}`} id={`cmd-${k}`} data-i={k} role="option" aria-selected={k === i} className={`cmdr ${k === i ? 'on' : ''}`} style={{ animationDelay: `${Math.min(k * 25, 175)}ms` }}
              onMouseMove={() => setI(k)} onClick={() => pick(it)}>
              <span className="cmdk">{it.kind}</span><span className="cmdt"><b>{it.t}</b>{it.s && <small>{it.s}</small>}</span>
            </button>))}
        </div>
      </div>
    </div>
  );
}
