'use client';
// Pièces communes des colonnes de navigation de la refonte A : le bloc de la
// personne connectée (jour et nuit, déconnexion) et les sous-onglets à pastille.
import { useLayoutEffect, useRef, useState } from 'react';
import { LogOut } from 'lucide-react';
import { ThemeToggle } from './AppRoot';
import { initials, useLogout, type Me } from './Shell';

export function UserBlock({ me, org }: { me: Me; org?: string }) {
  const logout = useLogout();
  return (
    <div className="ub">
      <span className="ubav" aria-hidden="true">{initials(me.name)}</span>
      <span className="ubn"><b>{me.name}</b><small>{org ?? (me.kind === 'GC' ? 'GC Développement' : 'Partenaire')}</small></span>
      <ThemeToggle />
      <button type="button" className="ico" onClick={logout} aria-label="Se déconnecter" title="Se déconnecter"><LogOut size={17} /></button>
    </div>
  );
}

// Sous-onglets : la pastille glisse d'un onglet à l'autre.
export function SubTabs<T extends string>({ items, cur, onPick, render }: { items: T[]; cur: T; onPick: (t: T) => void; render: (t: T) => React.ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const b = box.current?.querySelector<HTMLElement>('button[aria-current="page"]');
    if (b) setPill({ x: b.offsetLeft, w: b.offsetWidth });
  }, [cur, items.length]);
  return (
    <nav className="sbn sbn2" aria-label="Sous-parties" ref={box}>
      {pill && <span className="sbp" aria-hidden="true" style={{ transform: `translateX(${pill.x}px)`, width: pill.w }} />}
      {items.map((t) => <button key={t} type="button" className={t === cur ? 'on' : ''} aria-current={t === cur ? 'page' : 'false'} onClick={() => onPick(t)}>{render(t)}</button>)}
    </nav>
  );
}
