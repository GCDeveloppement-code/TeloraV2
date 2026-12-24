'use client';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Moon, Sun } from '@/components/icons';
import { displayCls } from '@/lib/display';
import { AskHost } from './Ask';
import { Tips } from './Tips';
import { useDisplay } from './DisplayProvider';

interface Theme { night: boolean; setSec: (s: string) => void }
const Ctx = createContext<Theme | null>(null);
export const useTheme = () => useContext(Ctx)!;
// Rubrique ouverte : le design « Couleurs » donne sa couleur à chaque rubrique.
export function useSec(sec: string) {
  const { setSec } = useTheme();
  useLayoutEffect(() => { setSec(sec); return () => setSec('home'); }, [sec, setSec]);
}

// Racine visuelle : design, jour ou nuit et options de lecture.
export function AppRoot({ children, extra = '' }: { children: React.ReactNode; extra?: string }) {
  const { d, night } = useDisplay();
  const [sec, setSec] = useState('home');
  const [sc, setSc] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // En-tête collant : on mesure sa hauteur (et celle de la barre de publication) pour que
  // ce qui colle en dessous (liste, thèmes) se place juste après.
  useEffect(() => {
    const el = root.current; if (!el) return;
    const onScroll = () => setSc(window.scrollY > 8);
    onScroll(); window.addEventListener('scroll', onScroll, { passive: true });
    let raf = 0, last = '', seen: Element[] = [];
    const ro = new ResizeObserver(() => measure());
    const measure = () => {
      const hd = el.querySelector<HTMLElement>('.chd, .hdr'), pb = el.querySelector<HTMLElement>('.topst');
      const h = hd ? hd.offsetHeight : 0, p = pb && pb.offsetHeight ? pb.offsetHeight + 4 : 0;
      // Écrit seulement ce qui change : poser une variable sur la racine recalcule le style de toute la page.
      const z = Number(el.style.getPropertyValue('--z')) || 1, key = `${h} ${p} ${z}`;
      if (key !== last) {
        last = key; el.style.setProperty('--chdh', `${h}px`); el.style.setProperty('--stk', `${h + p}px`);
        document.documentElement.style.scrollPaddingTop = `${(h + p + 12) * z}px`;
      }
      const now = [hd, pb].filter(Boolean) as Element[];
      if (now.some((x, i) => x !== seen[i]) || now.length !== seen.length) { ro.disconnect(); now.forEach((x) => ro.observe(x)); seen = now; }
    };
    const mo = new MutationObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measure); });
    mo.observe(el, { childList: true, subtree: true });
    measure();
    return () => { window.removeEventListener('scroll', onScroll); mo.disconnect(); ro.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  return (
    <Ctx.Provider value={{ night, setSec }}>
      <div ref={root} className={`app pal-amber ${night ? 'night' : 'day'} ${displayCls(d)} hs-${sec} ${sc ? 'sc' : ''} ${extra}`}
        style={d.txt > 100 ? ({ zoom: d.txt / 100, '--z': d.txt / 100 } as React.CSSProperties) : undefined}>
        <a className="skip" href="#contenu">Aller au contenu</a>
        {children}
        <AskHost />
        <Tips />
      </div>
    </Ctx.Provider>
  );
}

export function ThemeToggle() {
  const { night, set } = useDisplay();
  return (
    <button className="ico tgl" onClick={() => set({ mode: night ? 'jour' : 'nuit' })} aria-label={night ? 'Passer en mode jour' : 'Passer en mode nuit'}>
      <Sun size={18} className="sun" /><Moon size={18} className="moon" />
    </button>
  );
}

// Message en bas d'écran : plus il est long, plus il reste ; un nouveau message repart à zéro.
export function useToast(): [string, (t: string) => void] {
  const [text, setText] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const say = useCallback((t: string) => {
    if (timer.current) clearTimeout(timer.current);
    setText(t); timer.current = setTimeout(() => setText(''), Math.min(10000, Math.max(3200, t.length * 90)));
  }, []);
  return [text, say];
}

// La zone existe avant le message : les lecteurs d'écran annoncent alors tous les messages.
export function Toast({ text }: { text: string }) {
  return <div role="status">{text && <div className="toast ta">{text}</div>}</div>;
}
