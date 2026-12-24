'use client';
// Bloc qui s'ouvre dans la page : il se montre toujours à l'écran, sous l'en-tête collant,
// au lieu de s'ouvrir plus haut ou plus bas que ce que l'on regarde.
import { useEffect, useRef, type HTMLAttributes, type RefObject } from 'react';

export function useShown(box: RefObject<HTMLElement | null>, on: unknown = true) {
  useEffect(() => {
    if (!on) return;
    const go = () => box.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
    // Après l'animation d'ouverture : la taille est alors la bonne.
    const t = setTimeout(go, 60);
    return () => clearTimeout(t);
  }, [box, on]);
}

export function Shown(p: HTMLAttributes<HTMLDivElement>) {
  const box = useRef<HTMLDivElement>(null);
  useShown(box);
  return <div ref={box} {...p} />;
}
