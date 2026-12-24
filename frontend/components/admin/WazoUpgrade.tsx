'use client';
// Bouton « Mettre à jour » de Wazo : quand, code de double authentification, puis suivi en direct.
import { useState } from 'react';
import { CalendarClock, Check, Loader2, TriangleAlert, X } from '@/components/icons';
import { api } from '@/lib/api';
import { setData } from '@/lib/cache';

type By = { by: string | null };
export interface Upgrade {
  ready: boolean; plan: ({ at: string; to: string } & By) | null;
  run: ({ from: string | null; to: string; step: string; since: string } & By) | null;
  last: ({ from: string | null; to: string; at: string; result: 'ok' | 'avertissement' | 'refus' | 'restaure' | 'grave'; msg: string } & By) | null;
}
export const UPGRADE = '/admin/upgrade';
const pad = (n: number) => String(n).padStart(2, '0');
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const long = (d: string) => { const x = new Date(d); return `${x.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} à ${x.getHours()} h ${pad(x.getMinutes())}`; };
const by = (x: By) => (x.by ? `, par ${x.by}` : '');
const evening = () => { const d = new Date(); const late = d.getHours() >= 22; if (late) d.setDate(d.getDate() + 1); d.setHours(22, 0, 0, 0); return { d, l: late ? 'Demain à 22 h' : 'Ce soir à 22 h' }; };

// Formulaire ouvert par le bouton.
export function UpgradeForm({ to, done, say }: { to: string; done: () => void; say: (t: string) => void }) {
  const [mode, setMode] = useState<'soir' | 'now' | 'date'>('soir'); const [at, setAt] = useState(''); const [code, setCode] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const soir = evening(); const ok = code.length === 6 && (mode !== 'date' || (!!at && at > local(new Date())));
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); if (!ok || busy) return; setBusy(true); setErr(null);
    const d = mode === 'soir' ? soir.d : mode === 'now' ? new Date() : new Date(at);
    try { setData(UPGRADE, await api<Upgrade>(UPGRADE, { method: 'POST', body: { at: d.toISOString(), to, code } })); say(mode === 'now' ? 'La mise à jour démarre dans la minute' : 'Mise à jour prévue'); done(); }
    catch (x: any) { setErr(x.message); setCode(''); setBusy(false); }
  };
  return (
    <form className="mux" id="maj-form" onSubmit={go}>
      <p className="adw"><TriangleAlert size={15} />Coupe la téléphonie de tous les clients, le temps de la sauvegarde et de l’installation.</p>
      <div className="muf"><span>Quand</span>
        <span className="seg" role="group" aria-label="Quand">{([['soir', soir.l], ['date', 'Autre date'], ['now', 'Maintenant']] as const).map(([k, l]) => <button key={k} type="button" className={mode === k ? 'on' : ''} aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}</span>
        {mode === 'date' && <input className="in" type="datetime-local" min={local(new Date())} value={at} onChange={(e) => setAt(e.target.value)} aria-label="Date et heure" />}</div>
      <div className="muf"><label htmlFor="maj-code">Double authentification</label>
        <span className="dcode"><input id="maj-code" className="in" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="Code" />
          <button className="btn pri" disabled={!ok || busy}>{busy && <Loader2 size={15} className="spin" />}{mode === 'now' ? 'Mettre à jour maintenant' : 'Prévoir la mise à jour'}</button></span></div>
      {err && <p className="ade" role="alert">{err}</p>}
    </form>);
}

const STEPS: [string, string][] = [['telechargement', 'Téléchargement'], ['sauvegarde', 'Sauvegarde'], ['installation', 'Installation'], ['controle', 'Contrôle']];
const RESULT = { ok: ['ok', 'Mise à jour réussie'], avertissement: ['warn', 'Mise à jour faite, à vérifier'], refus: ['warn', 'Mise à jour non faite, rien n’a changé'], restaure: ['warn', 'Mise à jour annulée, ancienne version remise'], grave: ['bad', 'Mise à jour en échec'] } as const;

// Ce qui est prévu, en cours ou terminé.
export function UpgradeStatus({ u, say }: { u: Upgrade; say: (t: string) => void }) {
  const [busy, setBusy] = useState(false);
  const cancel = async () => { setBusy(true); try { setData(UPGRADE, await api<Upgrade>(UPGRADE, { method: 'DELETE' })); say('Mise à jour annulée'); } catch (x: any) { say(x.message); } setBusy(false); };
  if (u.run) {
    const back = u.run.step === 'retour', n = STEPS.findIndex(([k]) => k === u.run!.step);
    return <div className="mux" role="status">
      <p className="mul"><Loader2 size={16} className="spin" /><b>{back ? `Retour à la version ${u.run.from}` : `Mise à jour vers ${u.run.to}`}</b><small>{n === 0 ? 'La téléphonie marche encore' : n === 3 ? 'La téléphonie redémarre' : 'Téléphonie coupée'}{u.run.by && `. Lancée par ${u.run.by}`}</small></p>
      {!back && <ol className="mue">{STEPS.map(([k, l], i) => <li key={k} className={i < n ? 'done' : i === n ? 'on' : ''} aria-current={i === n ? 'step' : undefined}>{i < n ? <Check size={14} /> : <i>{i + 1}</i>}{l}</li>)}</ol>}
    </div>;
  }
  if (u.plan) return <div className="mux"><p className="mul"><CalendarClock size={16} /><b>Prévue {long(u.plan.at)}</b><small>Vers {u.plan.to}{by(u.plan)}</small><button className="btn sm2" onClick={cancel} disabled={busy}><X size={14} />Annuler</button></p></div>;
  if (u.last) { const [tone, l] = RESULT[u.last.result]; return <div className="mux"><p className="mul"><span className={`pill ${tone}`}>{l}</span><small>Vers {u.last.to}, {long(u.last.at)}{by(u.last)}</small></p>{u.last.msg && <p className="mum">{u.last.msg}</p>}</div>; }
  return null;
}
