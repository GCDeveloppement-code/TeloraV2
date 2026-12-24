'use client';
// Avant / après de la publication : ce que les appelants obtiennent aujourd'hui,
// et ce qu'ils obtiendront avec le brouillon (calcul dans lib/appel.ts).
import './diag.css';
import { Fragment, useMemo, useState } from 'react';
import { impacts, type Config } from '@/lib/appel';

const Line = ({ l }: { l: string[] }) => <>{l.map((x, i) => <Fragment key={i}>{i > 0 && <i aria-hidden="true">›</i>}{i > 0 && <span className="sr">, puis </span>}{x}</Fragment>)}</>;
export function Chain({ before, after }: { before: string[]; after: string[] }) {
  return <dl className="ba"><dt>Avant</dt><dd className="was"><Line l={before} /></dd><dt>Après</dt><dd className="now"><Line l={after} /></dd></dl>;
}

const FIRST = 3;
export function Impacts({ g }: { g: { PUB: Config; SV: Config } }) {
  const [all, setAll] = useState(false);
  const list = useMemo(() => impacts(g.PUB, g.SV), [g.PUB, g.SV]);
  return (
    <section className="imp"><h3 aria-level={2}>Ce qui change pour les appelants</h3>
      {!list.length ? <p className="mute">Rien ne change pour eux.</p> : <div className="imp-l">{(all ? list : list.slice(0, FIRST)).map((x, i) => (
        <article key={i} className="imp-i">
          <header><b className="num">{x.nums.length > 2 ? `${x.nums[0]} et ${x.nums.length - 1} autres` : x.nums.join(', ')}</b><span>{[x.when, x.keys].filter(Boolean).join(' · ').replace(/(\d) h\b(?: (?=\d))?/g, (m, d) => `${d}\u00a0h${m.endsWith(' ') ? '\u00a0' : ''}`)}</span></header>
          <Chain before={x.before} after={x.after} />
        </article>))}</div>}
      {list.length > FIRST && !all && <button type="button" className="lnk" onClick={() => setAll(true)}>Voir les {list.length} situations</button>}
    </section>
  );
}
