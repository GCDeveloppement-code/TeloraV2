'use client';
// Journal des appels, son export, et la liste des correspondants à rappeler.
import { useContext, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Download, Phone, PhoneMissed, Search, Voicemail } from '@/components/icons';
import { Card, Pager, Say, Seg, int, lineName, short, tel, useBlock, when, type Line, type Period } from './parts';

type Kind = 'ok' | 'vm' | 'no';
type Row = { id: number; at: number; out: boolean; kind: Kind; num: string; name: string; line: Line; wait: number | null; talk: number | null; who: string };
type Page = { total: number; pages: number; rows: Row[] };
export type Back = { num: string; name: string; line: Line; times: number; at: number; voicemail: boolean; tried: number | null };
const Tel = ({ n }: { n: string }) => (/^\+?\d{4,}$/.test(n) ? <a href={`tel:${n}`}>{tel(n)}</a> : <>{n || 'Numéro masqué'}</>);

export function CallBacks({ list }: { list: Back[] }) {
  if (!list.length) return <p className="mute">Personne à rappeler.</p>;
  return <ul className="esp-l">{list.map((c) => <li key={c.num}><div className="esp-row"><span className="esp-who"><b><Tel n={c.num} />{c.name && <span className="esp-nm2">{c.name}</span>}{c.times > 1 && <span className="esp-tag">{c.times} appels</span>}</b>
    <small className="cap">{when(c.at)}{c.voicemail ? ', arrivé sur la messagerie' : ''}{(c.line.num || c.line.label) && <>, {c.line.num ? <>au <span className="nw">{tel(c.line.num)}</span></> : c.line.label.toLowerCase()}</>}{c.tried ? `. Rappelé sans réponse ${when(c.tried).toLowerCase()}` : ''}</small></span>
    {/^\+?\d{4,}$/.test(c.num) && <a className="btn sm2" href={`tel:${c.num}`} aria-label={`Appeler ${tel(c.num)}`}><Phone size={14} />Appeler</a>}</div></li>)}</ul>;
}

const OUTCOME: Record<Kind, string> = { ok: 'Décroché', vm: 'Messagerie', no: 'Manqué' };
export function Journal({ period, people }: { period: Period; people: boolean }) {
  const { say, fail } = useContext(Say);
  const [dir, setDir] = useState<'' | 'in' | 'out'>(''), [kind, setKind] = useState<'' | Kind>(''), [text, setText] = useState(''), [q, setQ] = useState(''), [page, setPage] = useState(0), [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(0); }, 350); return () => clearTimeout(t); }, [text]);
  useEffect(() => setPage(0), [period]);
  const f = new URLSearchParams({ period, ...(dir && { dir }), ...(kind && { kind }), ...(q && { q }) }).toString();
  const { data, wait, busy: loading } = useBlock<Page>(`/portal/log?${f}&page=${page}`);
  async function save() {
    setBusy(true);
    try {
      const r = await fetch(`/api/portal/log/export?${f}`, { credentials: 'same-origin' });
      if (!r.ok) throw Object.assign(new Error(r.status === 429 ? 'Trop d’exports à la suite. Réessayez dans une minute.' : (await r.json().catch(() => null))?.message ?? 'L’export n’a pas abouti.'), { status: r.status });
      const u = URL.createObjectURL(await r.blob()), a = document.createElement('a'); a.href = u; a.download = `appels-${new Date().toLocaleDateString('sv-SE')}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10_000);
      say('Export téléchargé');
    } catch (e) { fail(e); }
    setBusy(false);
  }
  const res = (r: Row) => (r.out && r.kind !== 'ok' ? 'Sans réponse' : r.out ? 'Abouti' : OUTCOME[r.kind]);
  return (
    <Card title={data ? `${int(data.total)} appel${data.total > 1 ? 's' : ''}` : 'Appels'} right={<button type="button" className="btn" disabled={busy || !data?.total} onClick={save}><Download size={15} />Exporter</button>}>
      <div className="esp-fl">
        <label className="esp-q"><Search size={16} /><input className="in" type="search" maxLength={60} placeholder={people ? 'Numéro ou nom' : 'Numéro'} aria-label="Chercher un appel" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <Seg label="Sens" items={[['', 'Tous'], ['in', 'Reçus'], ['out', 'Passés']]} cur={dir} onPick={(v) => { setDir(v); setPage(0); }} />
        <select className="in" aria-label="Résultat" value={kind} onChange={(e) => { setKind(e.target.value as Kind); setPage(0); }}><option value="">Tous les résultats</option><option value="ok">Décrochés</option><option value="vm">Messagerie</option><option value="no">Sans réponse</option></select></div>
      {wait ?? (!data!.rows.length ? <p className="mute">Aucun appel.</p> : <div className={`esp-tw ${loading ? 'esp-dim' : ''}`}><table className="esp-t esp-j"><thead><tr><th scope="col">Correspondant</th><th scope="col">Résultat</th><th scope="col" className="sec">Date</th><th scope="col" className="sec">Numéro appelé</th>{people && <th scope="col" className="sec">Salarié</th>}<th scope="col" className="sec">Attente</th><th scope="col">Durée</th></tr></thead>
        <tbody>{data!.rows.map((r) => <tr key={`${r.id}${r.out}`}><th scope="row"><b className="nw"><Tel n={r.num} /></b>{r.name && <small>{r.name}</small>}<small className="mob cap">{when(r.at)}</small></th>
          <td><span className={`esp-rs ${r.kind}`}>{r.kind === 'vm' ? <Voicemail size={16} /> : r.kind === 'no' ? <PhoneMissed size={16} /> : r.out ? <ArrowUpRight size={16} /> : <ArrowDownLeft size={16} />}<span>{res(r)}</span></span></td><td className="sec cap">{when(r.at)}</td><td className="sec">{r.out ? '' : lineName(r.line)}{!r.out && r.line.num && r.line.label && <small className="inl">{r.line.label}</small>}</td>{people && <td className="sec">{r.who}</td>}<td className="sec">{r.wait === null ? '' : short(r.wait)}</td><td>{r.talk === null ? '' : short(r.talk)}</td></tr>)}</tbody></table></div>)}
      {data && <Pager page={page} pages={data.pages} onPage={setPage} />}
    </Card>
  );
}
