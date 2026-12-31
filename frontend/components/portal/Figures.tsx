'use client';
// Les chiffres du client : vue d'ensemble, numéros et files, équipe.
import { useState, type ReactNode } from 'react';
import { ArrowDownLeft, ChevronRight, Clock, Phone, PhoneMissed } from '@/components/icons';
import { Q } from '@/components/ops/rk-ui';
import { Bar, Columns, Heat, type Col } from './charts';
import { CallBacks, type Back } from './Journal';
import { Card, ExportTable, Seg, fileName, hit, int, pct, query, short, tel, useBlock, type Block, type Period } from './parts';

type Sum = { received: number; answered: number; voicemail: number; missed: number; rate: number | null; wait: number | null; fast: number | null; talk: number | null; out: number; outOk: number; peak: number };
type Num = { num: string; label: string; received: number; answered: number; voicemail: number; missed: number; rate: number | null; wait: number | null };
type QueueRow = { id: number; name: string; received: number; answered: number; abandoned: number; timeout: number; refused: number; closed: number; wait: number | null; rate: number | null };
type PersonRow = { id: string; name: string; ext: string; answered: number; out: number; talk: number };
export type Stats = { versus: string; now: Sum; before: Sum | null; series: { unit: 'hour' | 'day' | 'week'; items: { k: string; to: string | null; ok: number; vm: number; no: number; out: number }[] }; heat: { n: number; no: number }[][] | null; numbers: Num[]; queues: QueueRow[] | null; people: PersonRow[] | null };

const WAIT = 'De l’arrivée de l’appel à la réponse, messages d’accueil compris.';
const day = (s: string, o: Intl.DateTimeFormatOptions) => new Date(`${s}T12:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC', ...o });
const LONG = { weekday: 'long', day: 'numeric', month: 'long' } as const, DM = { day: 'numeric', month: 'short' } as const;
const cols = (s: Stats['series']): Col[] => s.items.map(({ k, to, ...v }) => (s.unit === 'hour' ? { x: `${k} h`, full: `${k} h à ${Number(k) + 1} h`, v }
  : s.unit === 'day' ? { x: day(k, s.items.length <= 7 ? { weekday: 'short', day: 'numeric' } : DM), full: day(k, LONG), v } : { x: day(k, DM), full: `Du ${day(k, DM)} au ${day(to!, { ...DM, year: 'numeric' })}`, v }));

// Écart avec la période précédente. `up` : une hausse est une bonne nouvelle ; absent : ni l'un ni l'autre.
function Delta({ now, before, unit, up }: { now: number | null; before: number | null | undefined; unit: 'pct' | 'pts' | 's'; up?: boolean }) {
  if (now === null || before === null || before === undefined || (unit === 'pct' && !before)) return null;
  const d = unit === 'pct' ? Math.round(((now - before) / before) * 100) : unit === 'pts' ? Math.round(now * 100) - Math.round(before * 100) : now - before;
  const tone = !d || up === undefined ? '' : (d > 0) === up ? 'ok' : 'bad';
  return <span className={`esp-d ${tone}`}>{!d ? 'Stable' : <><i aria-hidden="true">{d > 0 ? '▲' : '▼'}</i>{d > 0 ? '+' : '−'}{int(Math.abs(d))} {unit === 'pct' ? '%' : unit === 'pts' ? `point${Math.abs(d) > 1 ? 's' : ''}` : 's'}</>}</span>;
}

// Un graphique de demi-largeur seul sur sa rangée prend toute la place.
const HALF: Block[] = ['heat', 'back'];
function Rows({ list }: { list: [Block, ReactNode][] }) {
  let left = false;
  return <div className="esp-g">{list.map(([k, el], i) => { const half = HALF.includes(k) && (left || HALF.includes(list[i + 1]?.[0])); left = half && !left; return <div key={k} className={half ? 'h' : ''}>{el}</div>; })}</div>;
}

export function Overview({ d, busy, home, back, onCalls, onBack }: { d: Stats; busy: boolean; home: Block[]; back: Back[] | null; onCalls: (() => void) | null; onBack: () => void }) {
  const [way, setWay] = useState<'in' | 'out'>('in'), [pick, setPick] = useState<'n' | 'no'>('n');
  const { now: n, before: b } = d, c = cols(d.series);
  const Tile = ({ icon, label, help, value, children }: { icon: React.ReactNode; label: string; help?: string; value: React.ReactNode; children?: React.ReactNode }) => <div className="ovc"><span className="ovk">{icon}{label}{help && <Q t={help} />}</span><b className="num">{value}</b><span className="ovs">{children}</span></div>;
  const all: Record<Block, ReactNode> = {
    tiles: <div className="ovg stg">
        <Tile icon={<ArrowDownLeft size={15} />} label="Appels reçus" value={int(n.received)}><Delta now={n.received} before={b?.received} unit="pct" /></Tile>
        <Tile icon={<Phone size={15} />} label="Décrochés" value={pct(n.rate)}>{n.received > 0 && <span>{int(n.answered)} appel{n.answered > 1 ? 's' : ''}</span>}<Delta now={n.rate} before={b?.rate} unit="pts" up /></Tile>
        <Tile icon={<PhoneMissed size={15} />} label="Manqués" value={int(n.missed)}><Delta now={n.missed} before={b?.missed} unit="pct" up={false} /></Tile>
        <Tile icon={<Clock size={15} />} label="Attente moyenne" help={WAIT} value={short(n.wait)}><Delta now={n.wait} before={b?.wait} unit="s" up={false} /></Tile>
      </div>,
    more: <dl className="esp-k">
        {([['Sur messagerie', int(n.voicemail), <Delta key="d" now={n.voicemail} before={b?.voicemail} unit="pct" up={false} />], ['Répondus en 20 s', pct(n.fast), <Delta key="d" now={n.fast} before={b?.fast} unit="pts" up />], ['Conversation moyenne', short(n.talk), null],
          ['Appels passés', int(n.out), <Delta key="d" now={n.out} before={b?.out} unit="pct" />], ['Appels passés aboutis', pct(n.out ? n.outOk / n.out : null), null], ['Appels simultanés, au plus', int(n.peak), null]] as const).map(([l, v, x]) => <div key={l}><dt>{l}</dt><dd><b className="num">{v}</b>{x}</dd></div>)}
      </dl>,
    chart: <Columns title={way === 'in' ? 'Appels reçus' : 'Appels passés'} cols={c} series={way === 'in' ? [{ k: 'ok', l: 'Décrochés', c: 'var(--v-ok)' }, { k: 'vm', l: 'Messagerie', c: 'var(--v-vm)' }, { k: 'no', l: 'Manqués', c: 'var(--v-no)' }] : [{ k: 'out', l: 'Appels passés', c: 'var(--v-ok)' }]}
        right={<Seg label="Sens des appels" items={[['in', 'Reçus'], ['out', 'Passés']]} cur={way} onPick={setWay} />} />,
    heat: d.heat && <Card title="Affluence par jour et par heure" right={<Seg label="Appels comptés" items={[['n', 'Reçus'], ['no', 'Sans réponse']]} cur={pick} onPick={setPick} />}><Heat grid={d.heat} pick={pick} /></Card>,
    back: back && <Card title="À rappeler" right={back.length > 0 && <button type="button" className="btn sm2" onClick={onBack}>Tout voir<ChevronRight size={14} /></button>}><CallBacks list={back.slice(0, 6)} /></Card>,
    numbers: <NumbersCard d={d} />,
    queues: !d.queues || d.queues.length > 0 ? <QueuesCard d={d} /> : null,
    team: d.people && <TeamCard list={d.people} />,
  };
  const list = home.map((k): [Block, ReactNode] => [k, all[k]]).filter(([, el]) => el);
  return (
    <div className={busy ? 'esp-dim' : ''}>
      {list.length ? <Rows list={list} /> : <p className="mute">Aucun bloc n’est affiché.</p>}
      {onCalls && <p className="esp-more"><button type="button" className="btn" onClick={onCalls}>Voir le détail des appels<ChevronRight size={15} /></button></p>}
    </div>
  );
}

const most = (l: { received: number }[] | null) => Math.max(...(l ?? []).map((n) => n.received), 0);
// `period` : sur sa page, chaque tableau s'exporte tel qu'il est affiché.
const rate = (v: number | null) => (v === null ? '' : Math.round(v * 100));
type Shown = { d: Stats; period?: Period; q?: string };
function NumbersCard({ d, period, q = '' }: Shown) {
  const list = d.numbers.filter((n) => hit(q, n.num, n.label)), top = most(list);
  return <Card title="Numéros appelés" right={period && <ExportTable what="les numéros" name={fileName('numeros', period)} rows={[['Numéro', 'Ligne', 'Reçus', 'Décrochés', 'Décrochés (%)', 'Messagerie', 'Manqués', 'Attente moyenne (s)'], ...list.map((n) => [n.num || (n.label ? '' : 'Inconnu'), n.label, n.received, n.answered, rate(n.rate), n.voicemail, n.missed, n.wait ?? ''])]} />}>{list.length ? <div className="esp-tw"><table className="esp-t"><thead><tr><th scope="col">Numéro</th><th scope="col">Reçus</th><th className="esp-bc" aria-hidden="true" /><th scope="col">Décrochés</th><th scope="col" className="sec">Messagerie</th><th scope="col">Manqués</th><th scope="col" className="sec">Attente moyenne<Q t={WAIT} /></th></tr></thead>
        <tbody>{list.map((n) => <tr key={n.num || n.label || 'x'}><th scope="row"><b>{n.num ? tel(n.num) : n.label || 'Numéro inconnu'}</b>{n.num && n.label && <small>{n.label}</small>}</th><td>{int(n.received)}</td><td className="esp-bc"><Bar v={n.received} max={top} /></td><td>{pct(n.rate)}</td><td className="sec">{int(n.voicemail)}</td><td>{int(n.missed)}</td><td className="sec">{short(n.wait)}</td></tr>)}</tbody></table></div> : <p className="mute">{q.trim() ? 'Aucun numéro ne correspond.' : 'Aucun numéro.'}</p>}</Card>;
}
function QueuesCard({ d, period, q = '' }: Shown) {
  const list = d.queues?.filter((x) => hit(q, x.name)) ?? [], qt = most(list), half = period?.period === 'custom' && !!period.h1 && `${period.h1}${period.h2}`.includes(':30');
  if (!d.queues) return <Card title="Files d’attente"><p className="mute">Les chiffres des files ne sont pas disponibles pour le moment.</p></Card>;
  return <Card title="Files d’attente" help={<Q t={`Ces chiffres sont mis à jour toutes les 6 heures.${half ? ' Ils sont comptés par heure entière : une demi-heure est arrondie à l’heure pleine.' : ''}`} />}
    right={period && <ExportTable what="les files" name={fileName('files', period)} rows={[['File', 'Reçus', 'Décrochés', 'Décrochés (%)', 'Abandonnés', 'Sans réponse', 'Refusés', 'Attente moyenne (s)'], ...list.map((x) => [x.name, x.received, x.answered, rate(x.rate), x.abandoned, x.timeout, x.refused, x.wait ?? ''])]} />}>{!list.length ? <p className="mute">Aucune file ne correspond.</p> : <div className="esp-tw"><table className="esp-t"><thead><tr><th scope="col">File</th><th scope="col">Reçus</th><th className="esp-bc" aria-hidden="true" /><th scope="col">Décrochés</th><th scope="col">Abandonnés<Q t="L’appelant a raccroché avant qu’on lui réponde." /></th><th scope="col" className="sec">Sans réponse<Q t="Personne n’a décroché dans le temps prévu." /></th><th scope="col" className="sec">Refusés<Q t="File pleine ou personne de disponible." /></th><th scope="col" className="sec">Attente moyenne</th></tr></thead>
          <tbody>{list.map((q) => <tr key={q.id}><th scope="row"><b>{q.name}</b></th><td>{int(q.received)}</td><td className="esp-bc"><Bar v={q.received} max={qt} /></td><td>{pct(q.rate)}</td><td>{int(q.abandoned)}</td><td className="sec">{int(q.timeout)}</td><td className="sec">{int(q.refused)}</td><td className="sec">{short(q.wait)}</td></tr>)}</tbody></table></div>}</Card>;
}
function TeamCard({ list }: { list: PersonRow[] }) {
  const top = Math.max(...list.map((p) => p.answered + p.out), 0);
  return <Card title="Par personne">{list.length ? <div className="esp-tw"><table className="esp-t"><thead><tr><th scope="col">Personne</th><th scope="col">Décrochés</th><th scope="col">Passés</th><th className="esp-bc" aria-hidden="true" /><th scope="col">Temps en ligne</th></tr></thead>
    <tbody>{list.map((p) => <tr key={p.id}><th scope="row"><b>{p.name}</b><small>Poste {p.ext}</small></th><td>{int(p.answered)}</td><td>{int(p.out)}</td><td className="esp-bc"><Bar v={p.answered + p.out} max={top} /></td><td>{p.talk ? short(p.talk) : '-'}</td></tr>)}</tbody></table></div> : <p className="mute">Personne.</p>}</Card>;
}
export const LinesPage = ({ d, busy, period, q }: { d: Stats; busy: boolean; period: Period; q: string }) => <div className={`esp-stk ${busy ? 'esp-dim' : ''}`}><NumbersCard d={d} period={period} q={q} />{(!d.queues || d.queues.length > 0) && <QueuesCard d={d} period={period} q={q} />}</div>;
export const TeamPage = ({ list, busy, q }: { list: PersonRow[]; busy: boolean; q: string }) => <div className={busy ? 'esp-dim' : ''}><TeamCard list={list.filter((p) => hit(q, p.name, p.ext))} /></div>;

export const useStats = (p: Period) => useBlock<Stats>(`/portal/stats?${query(p)}`, 120_000);
