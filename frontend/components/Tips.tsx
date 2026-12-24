'use client';
// Bulle immédiate pour tout élément qui porte un « title » : même dessin que l'aide « ? »,
// à la place de l'infobulle du navigateur, qui tarde et ne s'affiche pas toujours.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { zoomOf } from '@/lib/display';
import { placeTip, themeOf, type Pos } from './Help';

const norm = (s: string) => s.replace(/ à |[–-]/g, ' ').replace(/\s+/g, '');
const same = (a: string, b: string) => norm(a) === norm(b);
const cut = (e: Element) => [e, ...e.querySelectorAll('*')].some((x) => x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 0);

export function Tips() {
  const [t, setT] = useState<{ el: HTMLElement; text: string } | null>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const tip = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let el: HTMLElement | null = null, text = '', click = '', can = false, wait: ReturnType<typeof setTimeout> | undefined;
    // Le « title » est retiré le temps du survol, sinon les deux bulles se montrent.
    const arm = () => { clearTimeout(wait); if (can) wait = setTimeout(() => { if (el?.isConnected && el.matches(':hover')) setT({ el, text }); }, 200); };
    const off = () => {
      clearTimeout(wait); can = false;
      if (el && !el.hasAttribute('title')) el.setAttribute('title', text);
      if (el) setT(null);
      el = null;
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const n = (e.target as Element).closest?.<HTMLElement>('[title]') ?? null;
      if (el?.contains(e.target as Node) && !(n && el.contains(n))) return;
      off();
      if (!n || !n.title || n instanceof HTMLIFrameElement) return;
      el = n; text = n.title;
      // Rien sur ce qui se glisse (la bulle cacherait la cible) ni sur un texte déjà lisible en entier.
      const show = !n.draggable && !same(n.innerText ?? n.textContent ?? '', text) || cut(n);
      n.removeAttribute('title');
      // Après un clic, ce qui s'ouvre sous une souris immobile n'appelle pas de bulle.
      if (`${e.clientX},${e.clientY}` === click) return;
      can = show; arm();
    };
    const gone = () => { if (el && !el.isConnected) off(); };
    const mo = new MutationObserver(gone);
    mo.observe(document.body, { childList: true, subtree: true });
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setT(null); };
    const hide = () => { clearTimeout(wait); can = false; setT(null); };
    // Le défilement ferme la bulle ; elle revient si la souris est toujours dessus à l'arrêt.
    const roll = () => { setT(null); arm(); };
    document.addEventListener('pointerover', over);
    document.documentElement.addEventListener('pointerleave', off);
    const down = (e: PointerEvent) => { click = `${e.clientX},${e.clientY}`; hide(); };
    document.addEventListener('pointerdown', down);
    document.addEventListener('dragstart', hide);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', roll, true);
    return () => {
      off(); mo.disconnect();
      document.removeEventListener('pointerover', over);
      document.documentElement.removeEventListener('pointerleave', off);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('dragstart', hide);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', roll, true);
    };
  }, []);

  useLayoutEffect(() => { setPos(t && tip.current ? placeTip(t.el, tip.current, 'center', 'bottom') : null); }, [t]);

  if (!t) return null;
  return createPortal(
    <span ref={tip} aria-hidden="true" className={`hlpt tipt ${pos ? `hlp-${pos.side}` : ''}`}
      style={{ ...themeOf(t.el), zoom: zoomOf(t.el), top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden', ['--ax' as string]: `${pos?.ax ?? 20}px` }}>{t.text}</span>,
    document.body);
}
