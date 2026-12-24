'use client';
// Essais réels, à côté du diagnostic : « Faire sonner » un poste, et « Tester la route
// d'appel » d'un numéro (Wazo lance un vrai appel, sans téléphone au départ).
// Un seul essai à la fois par client ; Wazo le coupe seul à la durée maximale.
import './call-test.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ask } from '@/components/Ask';
import { AlertTriangle, CheckCircle2, Loader2, PhoneCall, PhoneOff, Voicemail } from '@/components/icons';
import { Help } from '@/components/Help';
import { api } from '@/lib/api';
import { branches, routeAsk, toLive, nowParis, type LiveRaw } from '@/lib/appel';
import type { DiagEnv } from './Diag';

interface Leg { lineId: number; ext: string; who: string }
interface Test { id: string; kind: 'poste' | 'route'; ref: string; running: boolean; elapsed: number; ringing: Leg[]; rang: Leg[]; answered: Leg | null; auto: boolean; stopped: boolean }
type Reply = { test: Test | null };

// mine : cet essai est-il celui de ce bouton ? Un essai lancé avant de changer d'écran est repris au retour.
function useTest(id: string, mine: (t: Test) => boolean) {
  const [test, setTest] = useState<Test | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const seq = useRef(0), fit = useRef(mine); fit.current = mine;
  const take = useCallback((n: number, r: Reply, first = false) => { if (n === seq.current) setTest(r.test && fit.current(r.test) && (r.test.running || !first) ? r.test : null); }, []);
  useEffect(() => { const n = ++seq.current; api<Reply>(`/clients/${id}/essais`).then((r) => take(n, r, true), () => null); return () => { seq.current++; }; }, [id, take]);
  const running = !!test?.running;
  useEffect(() => {
    if (!running) return;
    let t: ReturnType<typeof setTimeout>, off = false;
    const loop = () => { const n = seq.current; api<Reply>(`/clients/${id}/essais`).then((r) => { take(n, r); }, () => null).finally(() => { if (!off) t = setTimeout(loop, 1000); }); };
    t = setTimeout(loop, 700);
    return () => { off = true; clearTimeout(t); };
  }, [id, running, take]);
  const send = async (path: string, method: string, body?: unknown) => {
    const n = ++seq.current; setBusy(true); setErr('');
    try { take(n, await api<Reply>(`/clients/${id}/essais${path}`, { method, body })); } catch (e: any) { if (n === seq.current) setErr(e.message); }
    setBusy(false);
  };
  return { test, busy, err, running, send, stop: () => send('', 'DELETE') };
}

const nameOf = (l: Leg) => `${l.who}${l.ext ? ` (${l.ext})` : ''}`;
const list = (l: Leg[]) => l.map(nameOf).join(', ');

type T = ReturnType<typeof useTest>;
const Go = ({ t, label, busyL, onClick, disabled, title }: { t: T; label: string; busyL: string; onClick: () => void; disabled?: boolean; title?: string }) => (t.running
  ? <button type="button" className="btn ct-stop" disabled={t.busy} onClick={t.stop}><PhoneOff size={16} />Arrêter</button>
  : <button type="button" className="btn" disabled={t.busy || disabled} title={title} onClick={onClick}>{t.busy ? <Loader2 size={16} className="spin" /> : <PhoneCall size={16} />}{t.busy ? busyL : label}</button>);

type Say = { s: 'run' | 'ok' | 'warn'; l: string; sub?: string };
function Line({ v, el }: { v: Say; el?: number }) {
  const I = v.s === 'run' ? PhoneCall : v.s === 'ok' ? CheckCircle2 : AlertTriangle;
  return <div className={`ct-l ${v.s}`}><I size={17} /><span role="status"><b>{v.l}</b>{v.sub && <small>{v.sub}</small>}</span>{el !== undefined && <span className="num ct-t">{el} s</span>}</div>;
}
const Err = ({ m }: { m: string }) => (m ? <p className="err ct-e" role="alert">{m}</p> : null);

// ===== Un poste =====
export function RingTest({ id, p }: { id: string; p: { lineId: number; ext: string; userUuid: string | null; st: string } }) {
  const t = useTest(id, (x) => x.kind === 'poste' && x.ref === String(p.lineId)), x = t.test;
  if (!p.userUuid) return null;
  const off = p.st === 'off' || p.st === 'fail';
  const say = (y: Test): Say => (y.running ? (y.answered ? { s: 'ok', l: 'Décroché', sub: 'Une musique passe dans le combiné' } : y.ringing.length ? { s: 'run', l: 'Ça sonne' } : { s: 'run', l: 'Appel du poste' })
    : y.answered ? { s: 'ok', l: 'Le poste a sonné et décroché' } : y.rang.length ? { s: 'ok', l: 'Le poste a sonné', sub: y.stopped ? undefined : 'Personne n’a décroché' } : { s: 'warn', l: 'Le poste n’a pas sonné' });
  return <>
    <Go t={t} label="Faire sonner" busyL="Appel" disabled={off} title={off ? 'Poste non enregistré : il ne peut pas sonner' : undefined} onClick={() => t.send(`/poste/${p.lineId}`, 'POST', {})} />
    {(x || t.err) && <div className="ct">{x && <Line v={say(x)} el={x.running ? x.elapsed : undefined} />}<Err m={t.err} /></div>}
  </>;
}

// ===== La route d'un numéro =====
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
export function RouteTest({ env, num }: { env: DiagEnv; num: string }) {
  const t = useTest(env.id, (x) => x.kind === 'route' && x.ref === num), x = t.test;
  const [prep, setPrep] = useState(false), [sent, setSent] = useState('');
  const svi = branches(env.cfg, `n:${num}`, nowParis()).some((b) => b.w.wants);

  async function go() {
    // Qui va sonner maintenant ? Lu dans Wazo à l'instant ; sans réponse, d'après la configuration seule.
    setPrep(true);
    const raw = await api<LiveRaw>(`/clients/${env.id}/ops/diag/live`).catch(() => null);
    setPrep(false);
    const text = routeAsk(env.cfg, num, nowParis(), raw && toLive(env.cfg, raw, env.closure));
    if (!await ask({ title: 'Lancer un vrai appel sur ce numéro ?', text, ok: 'Lancer l’appel' })) return;
    setSent(''); void t.send('/route', 'POST', { num });
  }
  const say = (y: Test): Say => {
    if (y.answered) return { s: 'ok', l: `Décroché par ${nameOf(y.answered)}`, sub: y.running ? 'L’appel se coupe tout seul' : undefined };
    const rang = y.rang.length ? `A sonné chez ${list(y.rang)}` : undefined;
    if (!y.running) return y.rang.length ? { s: 'ok', l: rang!, sub: y.stopped ? 'Appel arrêté' : 'Personne n’a décroché' } : { s: 'warn', l: 'Aucun poste n’a sonné', sub: y.auto ? 'L’appel est allé vers un menu, une annonce, une messagerie ou l’extérieur' : undefined };
    if (y.ringing.length) return { s: 'run', l: `Ça sonne chez ${list(y.ringing)}` };
    if (y.auto) return { s: 'run', l: 'Pris par un menu, une annonce, une messagerie ou l’extérieur', sub: rang };
    return { s: 'run', l: 'L’appel suit la route', sub: rang };
  };
  return <>
    <Go t={{ ...t, busy: t.busy || prep }} label="Tester la route d’appel" busyL={prep ? 'Lecture de Wazo' : 'Appel'} onClick={go} />
    <Help label="Tester la route d’appel" lines={['Wazo lance un vrai appel sur ce numéro : les téléphones sonnent, sans appeler de l’extérieur.', 'La version publiée est testée, pas le brouillon.', 'L’appel part de Wazo : la liaison avec l’opérateur n’est pas testée.']} />
    {(x || t.err) && <div className="ct">{x && <Line v={say(x)} el={x.running ? x.elapsed : undefined} />}
      {x?.running && svi && x.auto && <div className="ct-k"><span className="ct-kh"><Voicemail size={15} />Touches du SVI{sent && <b className="mono">{sent}</b>}</span>
        <div role="group" aria-label="Touches du SVI">{KEYS.map((k) => <button key={k} type="button" className="btn" disabled={t.busy} onClick={() => { setSent((s) => s + k); void t.send('/touche', 'POST', { digit: k }); }}>{k}</button>)}</div></div>}
      <Err m={t.err} /></div>}
  </>;
}
