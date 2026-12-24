'use client';
// Admin > Charge du serveur : ce qui ne va pas, la place qui reste, puis chaque mesure dans le temps.
import { useState } from 'react';
import { CheckCircle2, TriangleAlert } from '@/components/icons';
import { useApi } from '@/lib/cache';
import { Q } from '@/components/ops/rk-ui';
import { NumField, when } from './fields';
import { LoadChart, num, type Curve } from './LoadChart';
import { Wait } from './sections';
import './load.css';

type Lv = 'ok' | 'warn' | 'bad';
export interface Metric { k: string; g: 'machine' | 'tel' | 'wazo' | 'telora'; l: string; u: string; q?: string; agg: 'moy' | 'max'; warn: number | null; low: boolean; v: number | null; note?: string; lv: Lv | null }
interface Resource { k: string; l: string; u: string; cap: number | null; used: number; call: number; phone: number; src: 'exact' | 'mesure' | 'estime' | null }
interface Load {
  fresh: boolean; seen: string | null; since: string | null; limit: number; rate: number; metrics: Metric[];
  disk: { days: number | null; ready: boolean; freeGo: number | null }; backup: { days: number | null } | null;
  resources: Resource[]; room: { phones: number; by: string; days: number | null; ready: boolean } | null;
}
const GROUPS: [Metric['g'], string][] = [['machine', 'Machine'], ['tel', 'Téléphonie'], ['wazo', 'Wazo'], ['telora', 'Telora']];
const RANGES: [string, string][] = [['24h', '24 h'], ['7j', '7 jours'], ['90j', '90 jours']];
const SRC = { exact: null, mesure: 'Mesuré ici', estime: 'Estimé' } as const;
const DOT = { ok: 'ok', warn: 'fail', bad: 'off' } as const;
const val = (m: Metric) => (m.v === null ? 'Pas de mesure' : `${num(m.v)}${m.u ? ` ${m.u}` : ''}`);
const lasting = (d: number) => (d < 60 ? `${d} jour${d > 1 ? 's' : ''}` : d < 700 ? `${Math.round(d / 30)} mois` : `${Math.round(d / 365)} ans`);
const round = (n: number) => (n >= 1000 ? Math.floor(n / 100) * 100 : n >= 100 ? Math.floor(n / 10) * 10 : n);

function Problems({ d, pick }: { d: Load; pick: (k: string) => void }) {
  const l: { k: string; m?: string; lv: Lv; t: string; s: string }[] = d.metrics.filter((m) => m.lv && m.lv !== 'ok').map((m) => ({ k: m.k, m: m.k, lv: m.lv!, t: `${m.l}${m.g === 'wazo' ? ' (Wazo)' : m.g === 'telora' ? ' (Telora)' : ''}`, s: m.note || val(m) }));
  if (!d.fresh) l.push({ k: 'host', lv: 'bad', t: 'Mesures du serveur arrêtées', s: d.seen ? `Dernières le ${when(d.seen)}` : 'Jamais reçues' });
  if (d.disk.days !== null && d.disk.days < 60) l.push({ k: 'dd', m: 'disk', lv: d.disk.days < 14 ? 'bad' : 'warn', t: 'Disque bientôt plein', s: d.disk.days ? `Dans ${lasting(d.disk.days)} à ce rythme` : 'Plein' });
  if (d.backup && (d.backup.days === null || d.backup.days > 2)) l.push({ k: 'bk', lv: 'warn', t: 'Sauvegarde', s: d.backup.days === null ? 'Aucune sauvegarde trouvée' : `La dernière a ${lasting(Math.round(d.backup.days))}` });
  l.sort((a, b) => Number(b.lv === 'bad') - Number(a.lv === 'bad'));
  if (!l.length) return <p className="ldok"><CheckCircle2 size={18} />Rien à signaler</p>;
  return <ul className="ldpb" aria-label="À surveiller">{l.map((x) => <li key={x.k} className={x.lv}><TriangleAlert size={17} aria-label={x.lv === 'bad' ? 'Grave' : 'À surveiller'} /><b>{x.t}</b><span>{x.s}</span>{x.m && <button type="button" className="btn sm2" onClick={() => pick(x.m!)}>Voir la courbe<span className="sr"> : {x.t}</span></button>}</li>)}</ul>;
}

function Capacity({ d }: { d: Load }) {
  const [cl, setCl] = useState('50'); const [per, setPer] = useState('20'); const [rate, setRate] = useState<string | null>(null);
  const lines = Number(cl) * Number(per), calls = (lines * Number(rate ?? d.rate)) / 100, room = d.room;
  const rows = d.resources.map((r) => ({ ...r, now: r.cap ? (r.used / r.cap) * 100 : 0, add: r.cap ? ((calls * r.call + lines * r.phone) / r.cap) * 100 : 0 }));
  const known = rows.filter((r) => r.cap !== null && r.src);
  const over = known.filter((r) => r.now + r.add > d.limit).sort((a, b) => b.now + b.add - a.now - a.add); const by = d.resources.find((r) => r.k === room?.by);
  return (
    <section className="adb ldc">
      <div className="ldh">
        {room && by ? <>
          <p className="ldn"><small>Place restante</small><b>{num(round(room.phones))}</b><span>postes de plus</span></p>
          <dl>
            <dt>Bloquera en premier</dt><dd>{by.l}</dd>
            <dt>Plein dans</dt><dd>{room.days !== null ? lasting(room.days) : room.ready ? 'Plus de 5 ans, à ce rythme' : 'Pas encore assez de recul (14 jours)'}</dd>
            <dt>Fiabilité</dt><dd>{by.src === 'estime' ? <>Estimation<Q t="Ce serveur n’a pas encore vu assez d’appels. Le coût d’un appel vient d’un essai fait sur un Asterisk à part, doublé par prudence. Telora le remplacera par la mesure faite ici." /></> : 'Mesuré sur ce serveur'}</dd>
          </dl></> : <p className="mute">Place restante inconnue : aucune mesure du serveur</p>}
      </div>
      <div className="ldsim" role="group" aria-label="Simuler des clients en plus">
        <h3 aria-level={2}>Et si on ajoute</h3>
        <NumField v={cl} set={setCl} label="Clients en plus" unit="clients" /><span>de</span><NumField v={per} set={setPer} label="Postes par client" unit="postes" /><span>avec</span>
        <NumField v={rate ?? String(d.rate)} set={setRate} label="Appels en même temps pour 100 postes" unit="appels pour 100 postes" />
      </div>
      {known.length > 0 && <p className="ldv" role="status"><span className={`pill ${over.length ? 'bad' : 'ok'}`}>{over.length ? 'Ça ne tient pas' : 'Ça tient'}</span><span>{num(lines)} postes, {num(Math.round(calls))} appels en même temps{over.length > 0 && <>. Limite dépassée : {over.map((r) => r.l.toLowerCase().replace('asterisk', 'Asterisk')).join(', ')}</>}</span></p>}
      <ul className="ldr">{rows.map((r) => {
        const tot = r.now + r.add, ok = r.cap !== null;
        return <li key={r.k}><span className="ldl">{r.l}{r.src && SRC[r.src] && <small className="adt">{SRC[r.src]}</small>}</span>
          {ok ? <span className={`ldm ${r.src && tot > d.limit ? 'over' : ''}`} role="img" aria-label={`${r.l} : ${num(r.now)} % aujourd’hui${r.src ? `, ${num(tot)} % avec ces clients` : ''}, limite ${d.limit} %`}>
            <i style={{ width: `${Math.min(100, r.now)}%` }} /><i className="add" style={{ width: `${Math.max(0, Math.min(100 - Math.min(100, r.now), r.add))}%` }} /><em style={{ left: `${d.limit}%` }} /></span> : <span className="mute">{r.k === 'net' ? 'Débit du serveur à renseigner plus bas' : 'Pas de mesure'}</span>}
          <span className="ldp">{ok && (r.src ? <><b>{num(tot)} %</b></> : <><b>{num(r.now)} %</b><small>effet des postes pas encore mesurable</small></>)}</span></li>;
      })}</ul>
      <p className="ldg"><span><i />Aujourd’hui, en pointe</span><span><i className="add" />Clients en plus</span><span><em />Limite ({d.limit} %)</span></p>
    </section>);
}

export function LoadView({ children }: { children?: React.ReactNode }) {
  const { data: d, error } = useApi<Load>('/admin/load', { every: 60000 });
  const [k, setK] = useState('cpu'); const [r, setR] = useState('24h');
  const { data: c, error: ce } = useApi<Curve>(`/admin/load/curve?k=${k}&r=${r}`, { every: 60000 });
  if (!d) return error ? <p className="err">{error}</p> : <Wait />;
  const m = d.metrics.find((x) => x.k === k)!;
  const pick = (x: string) => { setK(x); document.getElementById('ld-courbe')?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); };
  return <>
    <Problems d={d} pick={pick} />
    <Capacity d={d} />
    <section className="adb ldx" id="ld-courbe">
      <header className="adbh"><h3 aria-level={2}>{m.l}{m.u && <small>{m.u}</small>}</h3>
        <span className="seg" role="group" aria-label="Période">{RANGES.map(([x, l]) => <button key={x} type="button" className={r === x ? 'on' : ''} aria-pressed={r === x} onClick={() => setR(x)}>{l}</button>)}</span></header>
      {ce && !c ? <p className="err">{ce}</p> : <LoadChart c={c} m={m} />}
    </section>
    <div className="ldgr">{GROUPS.map(([g, l]) => <section key={g} className="adb" aria-label={l}><header className="adbh"><h3 aria-level={2}>{l}</h3></header>
      {d.metrics.filter((x) => x.g === g).map((x) => <div key={x.k} className={`ldi ${x.k === k ? 'on' : ''}`}>
        <button type="button" aria-pressed={x.k === k} onClick={() => pick(x.k)}>
          {x.lv && x.warn !== null ? <span className={`dot ${DOT[x.lv]}`} role="img" aria-label={x.lv === 'ok' ? 'Normal' : x.lv === 'bad' ? 'Grave' : 'À surveiller'} /> : <span className="ldz" />}
          <span>{x.l}</span><b className={x.v === null ? 'mute' : ''}>{x.v !== null && x.note ? x.note : val(x)}</b></button>{x.q ? <Q t={x.q} /> : <span className="ldz" />}</div>)}
      {g === 'machine' && d.disk.freeGo !== null && <p className="ldf">Disque : {num(Math.round(d.disk.freeGo))} Go libres{d.disk.days !== null ? `, plein dans ${lasting(d.disk.days)} à ce rythme` : ''}</p>}
    </section>)}</div>
    {children}
  </>;
}
