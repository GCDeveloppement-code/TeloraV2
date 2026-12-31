'use client';
// Heures d'ouverture de la semaine, jour par jour. Rien ne part avant « Enregistrer ».
import { useContext, useEffect, useState } from 'react';
import { Copy, Plus, X } from '@/components/icons';
import { api } from '@/lib/api';
import { Card, Say, useBlock, type HomeData } from './parts';

type Data = { days: number[][][] | null; hol: string[]; more: boolean };
type Week = [string, string][][];
const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'], MAX = 4;
const USUAL: [string, string][] = [['09:00', '12:30'], ['14:00', '17:30']];
const pad = (n: number) => String(n).padStart(2, '0');
// Minuit se saisit 00:00 : au début de la journée comme à la fin.
const hm = (m: number) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
const mn = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const end = (s: string) => mn(s) || 1440;
const show = (d: number[][][]): Week => d.map((r) => r.map(([a, b]) => [hm(a), hm(b)]));
const holiday = (d: string) => { const [dd, mm] = d.split('/').map(Number); return new Date(Date.UTC(2024, mm - 1, dd)).toLocaleDateString('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'long' }).replace(/^1 /, '1er '); };

export function Hours({ onHome, dirty }: { onHome: (d: HomeData) => void; dirty: React.RefObject<boolean> }) {
  const { data, setData, wait } = useBlock<Data>('/portal/hours');
  return <Card title="Heures d’ouverture" cls="esp-hrs">{wait ?? (data!.days ? <Editor key={JSON.stringify(data!.days)} data={data!} dirty={dirty} onDone={(d) => { setData(d.hours); onHome(d.home); }} /> : <p className="esp-none">Vos horaires ne sont pas encore réglés. Contactez votre prestataire téléphonique.</p>)}</Card>;
}

function Editor({ data, dirty, onDone }: { data: Data; dirty: React.RefObject<boolean>; onDone: (d: { home: HomeData; hours: Data }) => void }) {
  const { say, fail } = useContext(Say);
  const was = data.days!, [w, setW] = useState(() => show(was)), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const changed = JSON.stringify(w) !== JSON.stringify(show(was));
  // Changer de rubrique ou fermer l'onglet demande confirmation tant que rien n'est enregistré.
  useEffect(() => {
    dirty.current = changed; if (!changed) return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', stop); return () => { dirty.current = false; window.removeEventListener('beforeunload', stop); };
  }, [changed, dirty]);
  const put = (i: number, r: Week[number]) => { setErr(''); setW((o) => o.map((d, j) => (j === i ? r : d))); };
  const add = (i: number) => { const from = Math.min(1380, end(w[i][w[i].length - 1][1]) + 60); put(i, [...w[i], [hm(from), hm(Math.min(1440, from + 180))]]); };
  const copy = (i: number) => { setErr(''); setW((o) => o.map((d) => (d.length ? o[i].map((r): [string, string] => [...r]) : d))); say(`Horaires du ${DAYS[i].toLowerCase()} recopiés sur les jours ouverts`); };
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (busy) return; setBusy(true); setErr('');
    try { onDone(await api('/portal/hours', { method: 'PUT', body: { days: w.map((d) => d.map(([a, b]) => [mn(a), end(b)])), was } })); say('Horaires enregistrés'); } catch (x: any) { if (x.status === 400) setErr(x.message); else fail(x); }
    setBusy(false);
  }
  return <form className="esp-hf" onSubmit={save}>
    <ul className="esp-wk">{DAYS.map((n, i) => { const d = w[i], on = d.length > 0; return <li key={n} role="group" aria-label={n}>
      <span className="esp-dn"><button type="button" role="switch" aria-checked={on} aria-label={`Ouvert le ${n.toLowerCase()}`} className={`swo ${on ? 'on' : ''}`} onClick={() => put(i, on ? [] : show(was)[i].length ? show(was)[i] : w.find((x) => x.length)?.map((r): [string, string] => [...r]) ?? USUAL)}><i /></button><b>{n}</b></span>
      <span className="esp-rg">{on ? d.map(([a, b], j) => { const set = (k: 0 | 1, v: string) => put(i, d.map((r, x): [string, string] => (x === j ? (k ? [r[0], v] : [v, r[1]]) : r))), nth = d.length > 1 ? `, plage ${j + 1}` : '';
        return <span key={j} className="esp-r1"><input className="in" type="time" required value={a} aria-label={`${n}${nth}, ouverture`} onChange={(e) => set(0, e.target.value)} />à<input className="in" type="time" required value={b} aria-label={`${n}${nth}, fermeture`} onChange={(e) => set(1, e.target.value)} />
          {d.length > 1 && <button type="button" className="ico" title="Retirer cette plage" aria-label={`${n}, retirer la plage ${j + 1}`} onClick={() => put(i, d.filter((_, x) => x !== j))}><X size={16} /></button>}</span>; }) : <span className="mute">Fermé</span>}</span>
      <span className="esp-bd" aria-hidden="true">{d.map(([a, b], j) => (a && b && end(b) > mn(a) ? <i key={j} style={{ left: `${mn(a) / 14.4}%`, width: `${(end(b) - mn(a)) / 14.4}%` }} /> : null))}</span>
      <span className="esp-da">{on && <><button type="button" className="ico" title="Ajouter une plage" aria-label={`${n}, ajouter une plage`} disabled={d.length >= MAX || !d[d.length - 1][1] || end(d[d.length - 1][1]) >= 1380} onClick={() => add(i)}><Plus size={17} /></button>
        <button type="button" className="ico" title="Recopier sur les autres jours ouverts" aria-label={`Recopier les horaires du ${n.toLowerCase()} sur les autres jours ouverts`} onClick={() => copy(i)}><Copy size={16} /></button></>}</span></li>; })}</ul>
    {data.hol.length > 0 && <p className="esp-none">Fermé aussi les jours fériés : {data.hol.map(holiday).join(', ')}.</p>}
    {data.more && <p className="esp-none">D’autres périodes, réglées par votre prestataire, s’ajoutent à ces horaires.</p>}
    {err && <p className="esp-err" role="alert">{err}</p>}
    <div className="esp-acts"><button type="button" className="btn" disabled={!changed || busy} onClick={() => { setErr(''); setW(show(was)); }}>Annuler</button><button className="btn pri" disabled={!changed || busy}>Enregistrer</button></div>
  </form>;
}
