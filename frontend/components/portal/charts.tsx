'use client';
// Graphiques de l'espace client. Chacun se lit aussi au clavier et en tableau.
import { useId, useRef, useState } from 'react';
import { List, BarChart3 } from '@/components/icons';
import { int } from './parts';

export type Serie = { k: string; l: string; c: string };
export type Col = { x: string; full: string; v: Record<string, number> };

// Graduations rondes : 0, puis 2 à 4 pas de 1, 2 ou 5 fois une puissance de dix.
function ticks(max: number) {
  const raw = Math.max(max, 1) / 4, p = 10 ** Math.floor(Math.log10(raw)), step = Math.max(1, [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw)!);
  return Array.from({ length: Math.ceil(Math.max(max, 1) / step) + 1 }, (_, i) => i * step);
}

export function Columns({ title, cols, series, right }: { title: string; cols: Col[]; series: Serie[]; right?: React.ReactNode }) {
  const [on, setOn] = useState<number | null>(null), [table, setTable] = useState(false);
  const id = useId(), plot = useRef<HTMLDivElement>(null);
  const sum = (c: Col) => series.reduce((n, s) => n + c.v[s.k], 0), t = ticks(Math.max(...cols.map(sum))), top = t[t.length - 1];
  // Une étiquette sur deux, trois… pour qu'elles ne se touchent pas.
  const every = Math.ceil(cols.length / 12), cur = on === null ? null : cols[on];
  const key = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (d) { e.preventDefault(); setOn((i) => Math.max(0, Math.min(cols.length - 1, i === null ? (d > 0 ? 0 : cols.length - 1) : i + d))); } else if (e.key === 'Escape') setOn(null);
  };
  return (
    <section className="ovp esp-card" aria-labelledby={id}>
      <div className="esp-ct"><h2 className="sub3" id={id}>{title}</h2><span className="esp-cr">{right}
        <button type="button" className="btn sm2" aria-pressed={table} onClick={() => setTable(!table)}>{table ? <><BarChart3 size={14} />Graphique</> : <><List size={14} />Tableau</>}</button></span></div>
      {table ? <div className="esp-tw" tabIndex={0} role="region" aria-labelledby={id}><table className="esp-t"><thead><tr><th scope="col">Période</th>{series.map((s) => <th key={s.k} scope="col">{s.l}</th>)}{series.length > 1 && <th scope="col">Total</th>}</tr></thead>
          <tbody>{cols.map((c) => <tr key={c.full}><th scope="row">{c.full}</th>{series.map((s) => <td key={s.k}>{int(c.v[s.k])}</td>)}{series.length > 1 && <td>{int(sum(c))}</td>}</tr>)}</tbody></table></div>
        : <>
          {series.length > 1 && <ul className="esp-lg">{series.map((s) => <li key={s.k}><i style={{ background: s.c }} />{s.l}</li>)}</ul>}
          <div className="esp-ch" ref={plot} tabIndex={0} role="group" aria-label={`${title}. Flèches gauche et droite pour lire chaque valeur.`} onKeyDown={key} onBlur={() => setOn(null)} onPointerLeave={() => setOn(null)}>
            <div className="esp-y" aria-hidden="true">{t.map((v) => <span key={v} style={{ bottom: `${(v / top) * 100}%` }}>{int(v)}</span>)}</div>
            <div className="esp-pl">{t.map((v) => <hr key={v} style={{ bottom: `${(v / top) * 100}%` }} />)}
              {cols.map((c, i) => <div key={c.full} className={`esp-co ${on === i ? 'on' : ''}`} onPointerEnter={() => setOn(i)} onPointerDown={() => setOn(i)}>
                <span className="esp-st2" style={{ height: `${(sum(c) / top) * 100}%` }}>{[...series].reverse().filter((s) => c.v[s.k]).map((s) => <i key={s.k} style={{ flexGrow: c.v[s.k], background: s.c }} />)}</span></div>)}
              {cur && <div className="esp-tip" style={on! < cols.length / 2 ? { left: `${((on! + 1) / cols.length) * 100}%` } : { right: `${(1 - on! / cols.length) * 100}%` }}>
                <b>{cur.full}</b>{series.map((s) => <span key={s.k}><i style={{ background: s.c }} />{s.l}<em>{int(cur.v[s.k])}</em></span>)}</div>}</div>
            <div className={`esp-x ${cols.length <= 7 ? "few" : ""}`} aria-hidden="true">{cols.map((c, i) => <span key={c.full} className={i % (every * 2) ? 'alt' : ''}>{i % every === 0 && <em>{c.x}</em>}</span>)}</div>
            <p className="esp-sr" role="status">{cur ? `${cur.full} : ${series.map((s) => `${s.l} ${cur.v[s.k]}`).join(', ')}` : ''}</p>
          </div></>}
    </section>
  );
}

const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
// Affluence : un vrai tableau, jours en lignes et heures en colonnes, coloré du plus pâle au plus fort.
export function Heat({ grid, pick }: { grid: { n: number; no: number }[][]; pick: 'n' | 'no' }) {
  const [on, setOn] = useState<[number, number] | null>(null);
  const used = Array.from({ length: 24 }, (_, h) => h).filter((h) => grid.some((d) => d[h].n));
  if (!used.length) return <p className="mute">Aucun appel.</p>;
  const hours = Array.from({ length: Math.max(...used) - Math.min(...used) + 1 }, (_, i) => Math.min(...used) + i), max = Math.max(1, ...grid.flat().map((c) => c[pick]));
  const say = (d: number, h: number) => `${DAYS[d]}, ${h} h à ${h + 1} h`, c = on && grid[on[0]][on[1]];
  return (<>
    <table className="esp-ht" onPointerLeave={() => setOn(null)}><thead><tr><th><span className="esp-sr">Jour</span></th>{hours.map((h) => <th key={h} scope="col">{h}<span className="esp-sr"> h</span></th>)}</tr></thead>
      <tbody>{grid.map((d, i) => <tr key={DAYS[i]}><th scope="row"><span className="esp-dl">{DAYS[i]}</span><span className="esp-ds" aria-hidden="true">{DAYS[i].slice(0, 2)}</span></th>
        {hours.map((h) => <td key={h} className={on && on[0] === i && on[1] === h ? 'on' : ''} onPointerEnter={() => setOn([i, h])} onPointerDown={() => setOn([i, h])} style={d[h][pick] ? { background: `color-mix(in oklab,var(--v-ok) ${Math.round(14 + (d[h][pick] / max) * 86)}%,var(--sf))` } : undefined}><span className="esp-sr">{d[h][pick]}</span></td>)}</tr>)}</tbody></table>
    <p className="esp-hc" aria-hidden="true">{c ? <><b>{say(...on!)}</b>{int(c.n)} reçu{c.n > 1 ? 's' : ''}, {int(c.no)} sans réponse</> : <><span>Moins</span><i className="esp-rp" /><span>Plus ({int(max)})</span></>}</p>
  </>);
}

// Part d'un tout dans une cellule : la barre aide, le chiffre dit.
export const Bar = ({ v, max }: { v: number; max: number }) => <span className="esp-bar" aria-hidden="true"><i style={{ width: `${max ? (v / max) * 100 : 0}%` }} /></span>;
