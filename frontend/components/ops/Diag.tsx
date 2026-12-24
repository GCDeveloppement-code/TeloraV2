'use client';
// « Pourquoi ça ne sonne pas ? » : suit l'appel dans la configuration publiée, à
// l'instant présent, avec l'état réel des postes, des renvois et du trunk.
import './diag.css';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, CircleHelp, Loader2, PhoneOff, RefreshCw } from '@/components/icons';
import { Help } from '@/components/Help';
import { branches, dateL, hourL, keysL, nowParis, numbersOf, toLive, verdict, walk, type Config, type Fix, type LiveRaw, type Step, type Verdict } from '@/lib/appel';
import { useApi } from '@/lib/cache';
import { RouteTest } from './CallTest';

export interface DiagEnv { id: string; cfg: Config; closure: any; go: (f: Fix) => void; can: (tab: string) => boolean }
type Props = { env: DiagEnv; num?: string; ext?: string; extra?: ReactNode };

export function Diag(p: Props) {
  const [on, setOn] = useState(false), id = useId();
  return (
    <div className="dg">
      <div className="dg-top">
        <button type="button" className="btn dg-go" aria-expanded={on} aria-controls={id} onClick={() => setOn(!on)}><CircleHelp size={16} />Pourquoi ça ne sonne pas ?</button>
        {p.extra}{p.num && <RouteTest env={p.env} num={p.num} />}
      </div>
      <div id={id}>{on && <Result {...p} />}</div>
    </div>
  );
}

const VI = { ok: CheckCircle2, warn: AlertTriangle, bad: PhoneOff };
const Head = ({ v, children }: { v: Verdict; children: ReactNode }) => { const I = VI[v.s]; return <div className={`dg-v ${v.s}`} role="status"><I size={18} /><span>{v.l}</span>{children}</div>; };
const TONE: Record<Step['s'], string> = { ok: '', info: '', warn: 'Attention : ', bad: 'Blocage : ' };

function Result({ env, num, ext }: Props) {
  const { data, error, reload } = useApi<LiveRaw>(`/clients/${env.id}/ops/diag/live`, { every: 15000 });
  const [busy, setBusy] = useState(false), [keys, setKeys] = useState<string | null>(null);
  const [now, setNow] = useState(() => nowParis());
  useEffect(() => { setNow(nowParis()); }, [data]);
  if (error) return <div className="dg-box"><p className="err">État en direct illisible : {error}</p></div>;
  if (!data) return <div className="dg-box"><p className="mute"><Loader2 size={15} className="spin" /> Lecture de Wazo…</p></div>;

  const C = env.cfg, live = toLive(C, data, env.closure), me = ext ? C.users.find((u) => u.ext === ext) : undefined;
  const all = me ? [] : branches(C, `n:${num}`, now, { live });
  // SVI : on ouvre sur la première touche qui ne sonne pas, sinon sur « rien n'est tapé ».
  const many = all.length > 1, ko = many ? all.find((b) => b.keys && !b.w.rings.length) : undefined;
  const cur = me ? null : all.find((b) => b.keys === (keys ?? ko?.keys ?? '')) ?? all[0];
  const w = me ? walk(C, `user:${me.key}`, now, { live }) : cur!.w;
  const v = verdict(C, w), via = me ? numbersOf(C, me.key, now, live) : [];
  const own = me && !live.users[me.key] ? { s: 'warn' as const, l: 'État de ce poste inconnu dans Wazo' } : v;
  // Un lien vers la fiche où l'on se trouve déjà n'apporte rien.
  const link = (f?: Fix) => (f && env.can(f.tab) && !(f.tab === 'nums' && num) && !(f.tab === 'postes' && me && f.id === me.ext) ? f : null);
  return (
    <div className="dg-box">
      <Head v={own}><Help label="Ce qui est vérifié" lines={['Suit la version publiée, pas le brouillon.', 'Croise les horaires, les renvois, le Ne pas déranger, l’enregistrement des téléphones et le trunk.', 'Une ligne déjà en communication n’est pas signalée.']} /></Head>
      <div className="dg-top"><span className="dg-at">{dateL(now.date)}, {hourL(now.min)}</span>
        <button type="button" className="btn sm2 ghost" disabled={busy} onClick={() => { setBusy(true); reload().catch(() => null).finally(() => setBusy(false)); }}><RefreshCw size={13} className={busy ? 'spin' : ''} />Revérifier</button></div>
      {many && <div className="seg" role="group" aria-label="Touche du SVI">{all.map((b) => <button key={b.keys} type="button" className={b === cur ? 'on' : ''} aria-pressed={b === cur} onClick={() => setKeys(b.keys)}><span className={`dot ${b.w.rings.length && live.trunk.s !== 'bad' ? 'ok' : 'off'}`} />{keysL(b.keys).replace(/^t/, 'T') || 'Rien tapé'}</button>)}</div>}
      <ol className="dg-steps" aria-label="Chemin de l’appel">{w.steps.map((s, i) => { const f = link(s.fix), prev = w.steps[i - 1];
        // Après une sonnerie, une fin d’appel n’explique pas que « ça ne sonne pas » : simple avertissement.
        const tone = s.dead && w.steps.slice(0, i).some((x) => x.ring) ? 'warn' : s.s; return (
        <li key={i} className={tone}><span className="dg-i" aria-hidden="true" /><span className="dg-t">{prev?.ring && !s.l.startsWith('Si ') && <small>Sans réponse</small>}<b>{TONE[tone] && <span className="sr">{TONE[tone]}</span>}{s.l}</b>{s.sub?.map((x) => <small key={x}>{x}</small>)}</span>
          {f && <button type="button" className="lnk" onClick={() => env.go(f)}>{f.l}</button>}</li>); })}</ol>
      {me && <><p className="dg-h">Numéros qui arrivent ici</p>
        {via.length ? <div className="dg-nums">{via.map((x) => <button key={x.id} type="button" onClick={() => env.go({ tab: 'nums', id: x.id, l: '' })}><span className={`dot ${x.s === 'ok' ? 'ok' : x.s === 'warn' ? 'fail' : 'bad'}`} /><b className="num">{x.num}</b><small>{x.l}</small></button>)}</div>
          : <p className="mute">Aucun numéro entrant n’y mène.</p>}</>}
    </div>
  );
}
