'use client';
// Clavier dans une fenêtre : le focus y entre à l'ouverture, y reste avec Tab, et revient
// au bouton d'origine à la fermeture. `trap` à faux : fenêtre légère, Tab peut en sortir.
import { useEffect, type RefObject } from 'react';

const ITEMS = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';
const items = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>(ITEMS)].filter((e) => e.tabIndex >= 0 && e.getClientRects().length > 0);

// Le bouton d'origine, ou celui de même nom s'il a été redessiné pendant que la fenêtre était ouverte.
const nameOf = (e: HTMLElement) => e.getAttribute('aria-label') || e.textContent || '';
const again = (e: HTMLElement) => (e.isConnected ? e : [...document.querySelectorAll<HTMLElement>(e.tagName)].find((x) => nameOf(x) === nameOf(e) && x.getClientRects().length > 0));

export function useFocusIn(box: RefObject<HTMLElement | null>, on: boolean, trap = true) {
  useEffect(() => {
    const b = box.current;
    if (!on || !b) return;
    // `autoFocus` a déjà pu agir : le bouton d'origine est alors celui noté juste avant.
    const from = b.contains(document.activeElement) || document.activeElement === document.body ? lastOutside : (document.activeElement as HTMLElement | null);
    if (!b.contains(document.activeElement)) {
      const l = items(b);
      // Un champ à remplir d'abord ; sinon la fenêtre elle-même, pour que son titre soit lu.
      const first = l.find((e) => e.matches('input:not([type=file]),select,textarea'));
      if (first) first.focus({ preventScroll: true });
      else { if (!b.hasAttribute('tabindex')) b.tabIndex = -1; b.focus({ preventScroll: true }); }
    }
    const key = (e: KeyboardEvent) => {
      if (!trap || e.key !== 'Tab' || e.defaultPrevented) return;
      const l = items(b);
      if (!l.length) { e.preventDefault(); return; }
      const a = document.activeElement, first = l[0], last = l[l.length - 1];
      if (e.shiftKey && (a === first || a === b)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    };
    b.addEventListener('keydown', key);
    return () => {
      b.removeEventListener('keydown', key);
      // Seulement si le focus se perdrait : un clic ailleurs garde sa place.
      requestAnimationFrame(() => { const a = document.activeElement; if ((!a || a === document.body) && from) again(from)?.focus({ preventScroll: true }); });
    };
  }, [box, on, trap]);
}

// Dernier élément actionné hors des fenêtres (utile quand un champ prend le focus au montage).
let lastOutside: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  const note = (e: Event) => { const t = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('button,a[href],input,select,summary,[tabindex]'); if (t && !t.closest('[role=dialog],dialog,.pop')) lastOutside = t; };
  document.addEventListener('focusin', note, true);
  document.addEventListener('pointerdown', note, true);
}
