'use client';
// Réglages rangés par thème : la liste des thèmes à gauche, les réglages du thème choisi à
// droite. Rien ne se déplie dans la page. Pendant une recherche, tous les thèmes qui
// correspondent s'affichent l'un sous l'autre.
import { useState, type ReactNode } from 'react';

export interface ThemeItem { k: string; l: string; icon: ReactNode; n?: number; tag?: ReactNode; body: ReactNode }

export function ThemeNav({ items, needle, at, onAt }: { items: ThemeItem[]; needle: string; at?: string | null; onAt?: (k: string) => void }) {
  const [own, setOwn] = useState<string | null>(null);
  const cur = at !== undefined ? at : own, setCur = onAt ?? setOwn;
  if (!items.length) return null;
  if (needle) return (
    <div className="tnv-all">{items.map((it) => (
      <section key={it.k} className="tnv-s"><h4 aria-level={3}><span className="ni">{it.icon}</span>{it.l}</h4><div className="rk-tb">{it.body}</div></section>))}
    </div>);
  const c = items.find((x) => x.k === cur) ?? items[0];
  return (
    <div className="tnv">
      <nav className="tnv-n" role="tablist" aria-label="Thèmes de réglages">{items.map((it) => (
        <button key={it.k} role="tab" aria-selected={it.k === c.k} className={it.k === c.k ? 'on' : ''} onClick={() => setCur(it.k)}>
          <span className="ni">{it.icon}</span><span className="tnv-l">{it.l}</span>{it.tag}{!!it.n && <span className="rk-cnt">{it.n}</span>}
        </button>))}
      </nav>
      <div className="tnv-b" role="tabpanel" key={c.k}><h4 aria-level={3}><span className="ni">{c.icon}</span>{c.l}</h4><div className="rk-tb">{c.body}</div></div>
    </div>);
}
