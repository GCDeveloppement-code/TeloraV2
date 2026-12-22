'use client';
// Pièces communes des colonnes de navigation de la refonte A : le bloc de la
// personne connectée (jour et nuit, déconnexion) et les sous-onglets à pastille.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLayoutEffect, useRef, useState } from 'react';
import { LogOut } from '@/components/icons';
import { ThemeToggle } from './AppRoot';
import { initials, useLogout, type Me } from './Shell';

export function UserBlock({ me }: { me: Me }) {
  const logout = useLogout();
  const path = usePathname();
  return (
    <div className="ub">
      <Link href="/affichage" className="ubb" aria-current={path === '/affichage' ? 'page' : undefined}>
        <span className="ubav" aria-hidden="true">{initials(me.name)}</span>
        <span className="ubn"><b>{me.name}</b><small>Affichage</small></span></Link>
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
    if (!b) return;
    setPill({ x: b.offsetLeft, w: b.offsetWidth });
    // Petit écran : la barre défile, l'onglet ouvert reste en vue.
    const n = box.current!; n.scrollLeft = b.offsetLeft - (n.clientWidth - b.offsetWidth) / 2;
  }, [cur, items.length]);
  return (
    <nav className="sbn sbn2" aria-label="Sous-parties" ref={box}>
      {pill && <span className="sbp" aria-hidden="true" style={{ transform: `translateX(${pill.x}px)`, width: pill.w }} />}
      {items.map((t) => <button key={t} type="button" className={t === cur ? 'on' : ''} aria-current={t === cur ? 'page' : 'false'} onClick={() => onPick(t)}>{render(t)}</button>)}
    </nav>
  );
}
