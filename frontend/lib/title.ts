'use client';
import { useEffect } from 'react';

// Titre de l'onglet du navigateur : l'écran d'abord, pour s'y retrouver avec plusieurs clients ouverts.
export function useTitle(...parts: (string | null | undefined)[]) {
  const t = [...parts.filter(Boolean), 'Telora'].join(' · ');
  useEffect(() => {
    const put = () => { if (document.title !== t) document.title = t; };
    put();
    // Next repose le titre commun après une navigation : on remet celui de l'écran.
    const mo = new MutationObserver(put); mo.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, [t]);
}
