'use client';
// Courbe d'une mesure : une seule ligne, le seuil en pointillés, lecture au survol ou aux flèches, et tableau.
import { useEffect, useId, useRef, useState } from 'react';
import { zoomOf } from '@/lib/display';
import type { Metric } from './Load';

export interface Curve { k: string; r: string; from: number; to: number; step: number; points: [number, number, number][] }
export const num = (v: number) => (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * (Math.abs(v) < 1 ? 100 : 10)) / (Math.abs(v) < 1 ? 100 : 10)).toLocaleString('fr-FR');
const H = 240, T = 14, B = 28, R = 14, L = 52;
const nice = (x: number) => { const p = 10 ** Math.floor(Math.log10(x || 1)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= x)!; };
const fr = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleString('fr-FR', o);
const long = (t: number, step: number) => fr(t, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', ...(step < 3600_000 ? { minute: '2-digit' } : {}) });

export function LoadChart({ c, m }: { c?: Curve; m: Metric }) {
  const box = useRef<HTMLDivElement>(null); const [w, setW] = useState(0); const [at, setAt] = useState<number | null>(null); const [tab, setTab] = useState(false); const id = useId();
  useEffect(() => { const e = box.current; if (!e) return; const o = new ResizeObserver(() => setW(e.clientWidth)); o.observe(e); return () => o.disconnect(); }, []);
  useEffect(() => setAt(null), [c?.k, c?.r]);
  const pts = c && c.k === m.k ? c.points : []; const i = m.agg === 'max' ? 2 : 1;
  const top = Math.max(...pts.map((p) => p[i]), m.warn !== null && pts.some((p) => p[i] > m.warn! * 0.4) ? m.warn * 1.1 : 0, m.u === '%' ? 5 : 1);
  const st = nice(top / 4), n = Math.ceil(top / st - 1e-9), max = m.u === '%' && st * n > 100 ? 100 : st * n;
  const x = (t: number) => L + ((t - c!.from) / (c!.to - c!.from)) * (w - L - R), y = (v: number) => T + (1 - Math.min(v, max) / max) * (H - T - B);
  // Un trou dans les mesures coupe la ligne : rien n'est inventé entre deux relevés.
  const runs: [number, number, number][][] = []; for (const p of pts) { const r = runs.at(-1); if (r && p[0] - r.at(-1)![0] <= c!.step * 1.6) r.push(p); else runs.push([p]); }
  const ticks: number[] = []; if (c && w) {
    const h = c.r === '24h' ? (w < 560 ? 6 : 3) : 24, every = c.r === '90j' ? (w < 560 ? 28 : 14) : c.r === '7j' && w < 420 ? 2 : 1; const d = new Date(c.from); d.setMinutes(0, 0, 0); d.setHours(Math.ceil((d.getHours() + 0.01) / h) * h);
    for (; +d < c.to; h === 24 ? d.setDate(d.getDate() + every) : d.setHours(d.getHours() + h)) ticks.push(+d);
  }
  const lab = (t: number) => (c!.r === '24h' ? `${new Date(t).getHours()} h` : c!.r === '7j' ? fr(t, { weekday: 'short', day: 'numeric' }) : fr(t, { day: 'numeric', month: 'short' }));
  const cur = at !== null ? pts[at] : null, u = m.u ? ` ${m.u}` : '';
  const find = (cx: number) => { const r = box.current!.getBoundingClientRect(), px = (cx - r.left) / (zoomOf(box.current!) || 1); let b = 0; pts.forEach((p, j) => { if (Math.abs(x(p[0]) - px) < Math.abs(x(pts[b][0]) - px)) b = j; }); setAt(b); };
  const key = (e: React.KeyboardEvent) => { const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (e.key === 'Escape') setAt(null); if (!s) return; e.preventDefault(); setAt((a) => Math.max(0, Math.min(pts.length - 1, a === null ? pts.length - 1 : a + s))); };
  const one = pts.length > 0 && w > 0 && c;
  return <div className="ldk">
    <div ref={box} className="ldbox" style={{ minHeight: H }}>
      {!c || c.k !== m.k ? null : !pts.length ? <p className="mute ldnone">Aucune mesure sur cette période</p> : one && <>
        <svg width={w} height={H} tabIndex={0} role="img" aria-label={`${m.l}, du ${long(c.from, c.step)} au ${long(c.to, c.step)}. Dernière valeur : ${num(pts.at(-1)![i])}${u}. Plus haut : ${num(Math.max(...pts.map((p) => p[2])))}${u}. Flèches gauche et droite pour lire les valeurs.`}
          onPointerMove={(e) => find(e.clientX)} onPointerDown={(e) => find(e.clientX)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={key}>
          {Array.from({ length: Math.round(max / st) + 1 }, (_, j) => j * st).filter((v) => v <= max).map((v) => <g key={v}><line className="gl" x1={L} x2={w - R} y1={y(v)} y2={y(v)} /><text x={L - 9} y={y(v) + 4} textAnchor="end">{v.toLocaleString('fr-FR')}</text></g>)}
          {ticks.map((t) => <text key={t} x={x(t)} y={H - 8} textAnchor={x(t) > w - 34 ? 'end' : x(t) < L + 14 ? 'start' : 'middle'}>{lab(t)}</text>)}
          {m.warn !== null && m.warn <= max && <><line className="th" x1={L} x2={w - R} y1={y(m.warn)} y2={y(m.warn)} /><text className="tl" x={w - R} y={y(m.warn) + (y(m.warn) < 26 ? 15 : -6)} textAnchor="end">Seuil {num(m.warn)}{u}</text></>}
          {runs.map((r) => <g key={r[0][0]}>{r.length > 1 ? <><path className="ar" d={`M${r.map((p) => `${x(p[0])},${y(p[i])}`).join('L')}L${x(r.at(-1)![0])},${y(0)}L${x(r[0][0])},${y(0)}Z`} /><path className="ln" d={`M${r.map((p) => `${x(p[0])},${y(p[i])}`).join('L')}`} /></> : <circle className="pt" cx={x(r[0][0])} cy={y(r[0][i])} r={4} />}</g>)}
          {cur && <><line className="cr" x1={x(cur[0])} x2={x(cur[0])} y1={T} y2={H - B} /><circle className="pt" cx={x(cur[0])} cy={y(cur[i])} r={5} /></>}
        </svg>
        {cur && <div className="ldt" role="status" style={x(cur[0]) > w / 2 ? { right: w - x(cur[0]) + 12 } : { left: x(cur[0]) + 12 }}><b>{num(cur[i])}{u}</b>{m.agg === 'moy' ? cur[2] !== cur[1] && <span>Plus haut : {num(cur[2])}{u}</span> : cur[2] !== cur[1] && <span>Moyenne : {num(cur[1])}{u}</span>}{m.warn !== null && <span>Seuil : {num(m.warn)}{u}</span>}<small>{long(cur[0], c.step)}</small></div>}
      </>}
    </div>
    {one && <><button type="button" className="lnk ldtb" aria-expanded={tab} aria-controls={id} onClick={() => setTab(!tab)}>{tab ? 'Masquer le tableau' : 'Voir en tableau'}</button>
      {tab && <div className="ldtw" id={id} tabIndex={0} role="region" aria-label={`Valeurs : ${m.l}`}><table className="adtb"><thead><tr><th>Quand</th><th>Moyenne{u && ` (${m.u})`}</th><th>Plus haut{u && ` (${m.u})`}</th></tr></thead><tbody>{[...pts].reverse().map((p) => <tr key={p[0]}><td>{long(p[0], c.step)}</td><td>{num(p[1])}</td><td>{num(p[2])}</td></tr>)}</tbody></table></div>}</>}
  </div>;
}
