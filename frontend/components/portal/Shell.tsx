'use client';
// Cadre de l'entrée de l'espace client, avant la connexion.
import { ReadingButton } from '@/components/Affichage';
import { ThemeToggle } from '@/components/AppRoot';
import { iniOf } from '@/components/services/engine';

type Rgb = [number, number, number];
const hex = (c: string): Rgb => { const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim()); const h = !m ? '2f3b52' : m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]; return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb; };
const lum = (c: Rgb) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: Rgb, b: Rgb) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// Fonce ou éclaircit la couleur jusqu'à un contraste de `min` avec le fond.
function readable(c: Rgb, bg: Rgb, to: number, min: number) { let k = 0, r = c; while (ratio(r, bg) < min && k < 1) { k += 0.04; r = c.map((v) => Math.round(v + (to - v) * k)) as Rgb; } return `rgb(${r.join(',')})`; }

// La couleur du partenaire ne sert qu'à sa pastille : tout le reste suit le design choisi.
export const brandStyle = (color?: string) => ({ '--brand': readable(hex(color ?? ''), [255, 255, 255], 0, 5) }) as React.CSSProperties;

export function Shell({ partner, children }: { partner?: { name: string; color: string }; children: React.ReactNode }) {
  return (
    <div className="esp main" style={brandStyle(partner?.color)}>
      <header className="esp-hd">
        {partner && <div className="esp-br"><span className="mg2" aria-hidden="true">{iniOf(partner.name)}</span><b>{partner.name}</b></div>}
        <span className="esp-tools"><ReadingButton /><ThemeToggle /></span>
      </header>
      <main id="contenu" tabIndex={-1}>{children}</main>
    </div>
  );
}
