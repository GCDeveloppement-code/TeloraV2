'use client';
// Intro de l'écran de connexion : un phénix traverse l'écran et le logo Telora
// apparaît dans son sillage. Elle ne joue qu'une fois par session de navigateur,
// jamais si le système demande de réduire les animations, et ne bloque jamais
// le formulaire (qui reste utilisable pendant le vol).
import { useEffect, useRef, useState } from 'react';
import { AnimatedSymbol, Wordmark } from './Brand';

const KEY = 'telora.intro';
const FLIGHT_MS = 3400;
const RUN_MS = 4600; // fin de l'arrivée du formulaire
type Mode = 'wait' | 'play' | 'still';

// Étincelles qui suivent le phénix, chacune un peu en retard et déviée.
const SPARKS = Array.from({ length: 14 }, (_, i) => ({
  delay: 0.2 + 0.035 * (i + 1),
  dx: ((i * 53) % 21) - 10,
  dy: ((i * 37) % 17) + 6,
  size: 3 + (i % 3),
}));

export function LoginIntro() {
  const [mode, setMode] = useState<Mode>('wait');
  const [flying, setFlying] = useState(false);
  const [path, setPath] = useState('');
  const lockup = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let seen = false;
    try {
      seen = sessionStorage.getItem(KEY) === '1';
      sessionStorage.setItem(KEY, '1');
    } catch { /* stockage indisponible : on joue l'intro */ }
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const r = lockup.current?.getBoundingClientRect();
    if (seen || calm || !r) { setMode('still'); return; }

    // Trajectoire calée sur la position réelle du logo : le phénix entre en bas à
    // gauche, passe sur le début du mot, puis ressort en haut à droite de l'écran.
    const W = window.innerWidth;
    const w = r.width, x0 = r.left, cy = r.top + r.height / 2;
    const n = (v: number) => Math.round(v);
    setPath(`M -300 ${n(cy + 300)} C ${n(x0 - 0.08 * w)} ${n(cy + 240)} ${n(x0 + 0.13 * w)} ${n(cy + 28)} ${n(x0 + 0.41 * w)} ${n(cy)} S ${n(x0 + 1.14 * w)} ${n(cy - 100)} ${n(W + 160)} -110`);
    setMode('play');
    setFlying(true);
    // Le formulaire entre à la fin du vol, comme sur la maquette.
    const root = document.documentElement;
    root.classList.add('lgi-run');
    const t = window.setTimeout(() => setFlying(false), FLIGHT_MS);
    const u = window.setTimeout(() => root.classList.remove('lgi-run'), RUN_MS);
    return () => { window.clearTimeout(t); window.clearTimeout(u); root.classList.remove('lgi-run'); };
  }, []);

  const offset = { offsetPath: `path('${path}')` } as React.CSSProperties;

  return (
    <div className={`lgi lgi-${mode}`}>
      {flying && (
        <div className="lgi-sky" aria-hidden="true">
          <svg className="lgi-trail">
            <defs>
              <linearGradient id="lgi-tg" x1="0" y1="1" x2="1" y2="0">
                <stop offset="0" stopColor="#5c1035" stopOpacity="0" />
                <stop offset=".6" stopColor="#c8323d" />
                <stop offset="1" stopColor="#f08a5d" />
              </linearGradient>
            </defs>
            <path className="g" pathLength={1000} d={path} />
            <path className="c" pathLength={1000} d={path} />
          </svg>
          {SPARKS.map((s, i) => (
            <span key={i} className="lgi-spk" style={{ ...offset, animationDelay: `${s.delay}s`, width: s.size, height: s.size, ['--dx' as string]: `${s.dx}px`, ['--dy' as string]: `${s.dy}px` }} />
          ))}
          <div className="lgi-bird" style={offset}><img src="/phenix-vol.svg" alt="" width={340} height={217} /></div>
        </div>
      )}
      <div className="lgi-lk" ref={lockup}>
        <span className="lgi-sym"><AnimatedSymbol /></span>
        <span className="lgi-wm"><Wordmark className="lgi-w" /></span>
        <span className="lgi-v2" aria-label="version 2">V2</span>
      </div>
    </div>
  );
}

// Braises qui montent en continu dans le panneau de marque.
const EMBERS = Array.from({ length: 16 }, (_, i) => {
  const r = (n: number) => { const v = Math.sin((i + 1) * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
  return { x: r(1) * 92 + 4, s: r(2) * 2.5 + 1.5, d: r(3) * 4 + 6, l: r(4) * 8 };
});

export function Embers() {
  return (
    <div className="lgi-emb" aria-hidden="true">
      {EMBERS.map((e, i) => (
        <span key={i} style={{ left: `${e.x.toFixed(1)}%`, width: e.s, height: e.s, animationDuration: `${e.d.toFixed(2)}s`, animationDelay: `-${e.l.toFixed(2)}s` }} />
      ))}
    </div>
  );
}

// Noyau de Synapse (marque sœur), en dégradé Rubis.
function SynapseCore() {
  return (
    <svg viewBox="9 6 82 88" width="22" height="24" aria-hidden="true">
      <defs><linearGradient id="lgi-sy" gradientUnits="userSpaceOnUse" x1="14" y1="10" x2="86" y2="90"><stop offset="0" stopColor="#9f1239" /><stop offset="1" stopColor="#f43f5e" /></linearGradient></defs>
      <g fill="url(#lgi-sy)">
        <path fillRule="evenodd" d="M31.6 50.12 a17.67 17.67 0 1 0 35.35 0 a17.67 17.67 0 1 0 -35.35 0 Z M41.14 50.12 a8.13 8.13 0 1 0 16.26 0 a8.13 8.13 0 1 0 -16.26 0 Z" />
        <path d="M33.45 15.77 a9.77 9.77 0 1 0 19.53 0 a9.77 9.77 0 1 0 -19.53 0 Z" />
        <path d="M75.19 47.16 a7.91 7.91 0 1 0 15.81 0 a7.91 7.91 0 1 0 -15.81 0 Z" />
        <path d="M51.29 83.77 a10.23 10.23 0 1 0 20.46 0 a10.23 10.23 0 1 0 -20.46 0 Z" />
        <path d="M9 61.73 a8.37 8.37 0 1 0 16.74 0 a8.37 8.37 0 1 0 -16.74 0 Z" />
        <path d="M57.69 34.58 C49.01 29.87 49.2 25.22 51.8 20.42 A9.77 9.77 0 1 0 36.74 23.08 C40.82 26.7 42.6 31 36.05 38.4 Z" />
        <path d="M64.32 59.39 C69.98 50.2 74.83 51.36 78.95 53.89 A7.91 7.91 0 1 0 77.84 41.25 C74.23 44.46 69.65 46.44 62.48 38.37 Z" />
        <path d="M43.52 66.83 C53.07 70.12 53.75 74.91 51.85 80.44 A10.23 10.23 0 1 0 66.79 75 C61.78 71.98 59.22 67.88 64.42 59.22 Z" />
        <path d="M32.38 44.94 C29.33 54.88 24.53 55.17 19.82 53.73 A8.37 8.37 0 1 0 24.4 66.28 C27.07 62.15 30.94 59.29 39.66 64.95 Z" />
      </g>
    </svg>
  );
}

// Mentions en pied du panneau de marque : Synapse (en couleur, c'est la maison)
// et Wazo (en gris au repos, en couleur au survol, comme le veut la charte).
export function PartnerPills() {
  return (
    <div className="lgi-pp">
      <span className="pwz lgi-p syn">Gérable depuis<span className="syn-l"><SynapseCore /><img src="/synapse.svg" alt="Synapse" /></span></span>
      <span className="pwz lgi-p">Propulsé par<img src="/wazo.png" alt="Wazo Platform" /></span>
    </div>
  );
}
