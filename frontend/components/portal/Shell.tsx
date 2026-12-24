'use client';
// Cadre de l'espace client : couleur du partenaire, rendue lisible sur fond clair comme sombre.
import { useDisplay } from '@/components/DisplayProvider';
import { ReadingButton } from '@/components/Affichage';
import { ThemeToggle } from '@/components/AppRoot';
import { iniOf } from '@/components/services/engine';

type Rgb = [number, number, number];
const hex = (c: string): Rgb => { const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim()); const h = !m ? '2f3b52' : m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]; return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb; };
const lum = (c: Rgb) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: Rgb, b: Rgb) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// Fonce ou éclaircit la couleur jusqu'à un contraste de `min` avec le fond.
function readable(c: Rgb, bg: Rgb, to: number, min: number) { let k = 0, r = c; while (ratio(r, bg) < min && k < 1) { k += 0.04; r = c.map((v) => Math.round(v + (to - v) * k)) as Rgb; } return `rgb(${r.join(',')})`; }

export function Shell({ partner, client, right, children }: { partner?: { name: string; color: string }; client?: string; right?: React.ReactNode; children: React.ReactNode }) {
  const { night, d } = useDisplay();
  const c = hex(partner?.color ?? ''), min = d.hc ? 7.5 : 5;
  const style = { '--brand': readable(c, [255, 255, 255], 0, min), '--accent': night ? readable(c, [30, 36, 48], 255, min) : readable(c, [240, 243, 248], 0, min) } as React.CSSProperties;
  return (
    <div className={`esp ${night ? 'esp-n' : ''}`} style={style}>
      <header className="esp-hd">
        {partner && <span className="esp-mg" aria-hidden="true">{iniOf(partner.name)}</span>}
        {partner && <span className="esp-nm">{client && <b>{client}</b>}{client ? <small>{partner.name}</small> : <b>{partner.name}</b>}</span>}
        <span className="esp-tools"><ReadingButton /><ThemeToggle />{right}</span>
      </header>
      <main id="contenu" tabIndex={-1}>{children}</main>
    </div>
  );
}
