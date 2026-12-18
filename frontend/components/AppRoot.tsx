'use client';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { THEME_COOKIE, type Pal } from '@/lib/theme';

interface Theme { night: boolean; pal: Pal; pview: boolean; setNight: (v: boolean) => void; setPal: (p: Pal) => void; setPview: (v: boolean) => void }
const Ctx = createContext<Theme | null>(null);
export const useTheme = () => useContext(Ctx)!;

function read<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } }
function write(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } }

// Racine visuelle : reprend la classe `.app` de la maquette (thème, palette,
// vue partenaire). Les préférences restent dans le navigateur de chacun.
// Le thème vit aussi dans un cookie : le serveur rend directement le bon thème,
// sans éclair au chargement ni écart à l'hydratation.
function remember(night: boolean, pal: Pal) {
  try { document.cookie = `${THEME_COOKIE}=${night ? 'night' : 'day'}.${pal}; path=/; max-age=31536000; samesite=lax`; } catch { /* cookies refusés */ }
}

export function AppRoot({ children, extra = '', initial }: { children: React.ReactNode; extra?: string; initial?: { night: boolean; pal: Pal } | null }) {
  const [night, setN] = useState(initial?.night ?? true);
  const [pal, setP] = useState<Pal>(initial?.pal ?? 'amber');
  const [pview, setPview] = useState(false);
  const [sc, setSc] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // En-tête collant : on mesure sa hauteur (et celle de la barre de publication) pour que
  // ce qui colle en dessous (liste, thèmes) se place juste après.
  useEffect(() => {
    const el = root.current; if (!el) return;
    const onScroll = () => setSc(window.scrollY > 8);
    onScroll(); window.addEventListener('scroll', onScroll, { passive: true });
    let raf = 0, seen: Element[] = [];
    const ro = new ResizeObserver(() => measure());
    const measure = () => {
      const hd = el.querySelector<HTMLElement>('.chd, .hdr'), pb = el.querySelector<HTMLElement>('.topst');
      const h = hd ? hd.offsetHeight : 0, p = pb && pb.offsetHeight ? pb.offsetHeight + 4 : 0;
      el.style.setProperty('--chdh', `${h}px`); el.style.setProperty('--stk', `${h + p}px`);
      document.documentElement.style.scrollPaddingTop = `${h + p + 12}px`;
      const now = [hd, pb].filter(Boolean) as Element[];
      if (now.some((x, i) => x !== seen[i]) || now.length !== seen.length) { ro.disconnect(); now.forEach((x) => ro.observe(x)); seen = now; }
    };
    const mo = new MutationObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measure); });
    mo.observe(el, { childList: true, subtree: true });
    measure();
    return () => { window.removeEventListener('scroll', onScroll); mo.disconnect(); ro.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  useEffect(() => {
    if (initial) return;
    const n = read('telora.night', true), p = read<Pal>('telora.pal', 'amber');
    setN(n); setP(p); remember(n, p);
  }, [initial]);
  const setNight = (v: boolean) => { setN(v); write('telora.night', v); remember(v, pal); };
  const setPal = (p: Pal) => { setP(p); write('telora.pal', p); remember(night, p); };
  return (
    <Ctx.Provider value={{ night, pal, pview, setNight, setPal, setPview }}>
      <div ref={root} className={`app pal-${pal} ${night ? 'night' : 'day'} ${pview ? 'pview' : ''} ${sc ? 'sc' : ''} ${extra}`}>{children}</div>
    </Ctx.Provider>
  );
}

export function ThemeToggle() {
  const { night, setNight } = useTheme();
  return (
    <button className="ico tgl" onClick={() => setNight(!night)} aria-label="Basculer entre jour et nuit">
      <Sun size={18} className="sun" /><Moon size={18} className="moon" />
    </button>
  );
}

export function Toast({ text }: { text: string }) {
  return text ? <div className="toast ta" role="status">{text}</div> : null;
}
