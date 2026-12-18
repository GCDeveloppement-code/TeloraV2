'use client';
// Logo de l'écran de connexion. Le phénix en vol est mis de côté pour la V2 :
// le logo apparaît seul, posé sur la nuit Telora.
import { AnimatedSymbol, Wordmark } from './Brand';

export function LoginIntro() {
  return (
    <div className="lgi lgi-still">
      <div className="lgi-col">
        <div className="lgi-lk">
          <span className="lgi-sym"><AnimatedSymbol /></span>
          <span className="lgi-wm"><Wordmark className="lgi-w" /></span>
          <span className="lgi-v2" aria-label="version 2">V2</span>
        </div>
        <p className="lgs">Où l’innovation rencontre la communication</p>
      </div>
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
