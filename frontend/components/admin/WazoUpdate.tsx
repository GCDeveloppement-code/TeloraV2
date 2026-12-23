'use client';
// Admin > Mise à jour Wazo : version installée, dernière publiée, et ce que change chaque version.
import { useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, RefreshCw, TriangleAlert } from '@/components/icons';
import { api } from '@/lib/api';
import { setData, useApi } from '@/lib/cache';
import { Row, when } from './fields';
import { Wait } from './sections';

interface Note { k: string; t: string }
interface Release { v: string; date: string; before: Note[]; parts: { l: string; items: Note[] }[] }
export interface Update { installed: string | null; latest: string | null; checkedAt: string | null; error: string | null; state: 'inconnu' | 'version' | 'retard' | 'ajour'; releases: Release[]; partial: boolean }
export const UPDATE = '/admin/update';
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const DOC = 'https://wazo-platform.org/uc-doc/upgrade/';

// Les notes restent dans la langue de Wazo : lang="en" pour les lecteurs d'écran.
const Notes = ({ l, items, warn }: { l: string; items: Note[]; warn?: boolean }) => (
  <div className={`adup ${warn ? 'w' : ''}`}><h4>{warn && <TriangleAlert size={15} />}{l}</h4><ul lang="en">{items.map((n, i) => <li key={i}>{n.k && <b>{n.k}</b>}{n.t}</li>)}</ul></div>);

function Cmd({ l, q, c }: { l: string; q?: string; c: string }) {
  const [ok, setOk] = useState(false);
  return <Row k={c} l={l} q={q}><code className="adv">{c}</code><button className={`btn sm2 ${ok ? 'ok2' : ''}`} aria-label={`Copier ${c}`} onClick={async () => { if (!(await navigator.clipboard.writeText(c).then(() => true, () => false))) return; setOk(true); setTimeout(() => setOk(false), 2000); }}>{ok ? <Check size={14} /> : <Copy size={14} />}{ok ? 'Copié' : 'Copier'}</button></Row>;
}

export function WazoUpdate({ say }: { say: (t: string) => void }) {
  const { data: d, error } = useApi<Update>(UPDATE, { fresh: 10000 }); const [busy, setBusy] = useState(false);
  if (!d) return error ? <p className="err">{error}</p> : <Wait />;
  const check = async () => { setBusy(true); try { const r = await api<Update>(UPDATE, { method: 'POST' }); setData(UPDATE, r); if (!r.error) say('Vérification faite'); } catch (x: any) { say(x.message); } setBusy(false); };
  const n = d.releases.length;
  const pill = d.state === 'retard' ? ['warn', `${d.partial ? 'Au moins ' : ''}${n} version${n > 1 ? 's' : ''} de retard`] : d.state === 'ajour' ? ['ok', 'À jour'] : d.state === 'version' ? ['bad', 'Version installée inconnue'] : ['warn', 'Pas encore vérifié'];
  return <>
    <div className="adst">
      <div className="adsc"><small>Version installée</small><b>{d.installed ?? 'Wazo injoignable'}</b><small><span className={`pill ${pill[0]}`}>{pill[1]}</span></small></div>
      <div className="adsc"><small>Dernière version publiée</small><b>{d.latest ?? '?'}</b>{d.latest && d.releases[0] && <small>{day(d.releases[0].date)}</small>}</div>
      <div className="adsc"><small>Dernière vérification</small><b>{d.checkedAt ? when(d.checkedAt) : 'Aucune'}</b><small>Le 2 de chaque mois à 9 h</small></div>
    </div>
    <div className="adupb"><button className="btn" onClick={check} disabled={busy}>{busy ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}Vérifier maintenant</button>
      {d.error && <span className="ade" role="alert">{d.error}</span>}</div>
    {d.state === 'retard' && <section className="adb"><header className="adbh"><h3>Sur le serveur Wazo</h3><span className="pill warn">Coupe la téléphonie de tous les clients</span><a className="btn sm2" href={DOC} target="_blank" rel="noreferrer"><ExternalLink size={14} />Guide de Wazo</a></header>
      <Cmd l="Télécharger à l’avance" q="Sans coupure" c="wazo-upgrade -d" /><Cmd l="Mettre à jour" q="Un soir, après une sauvegarde" c="wazo-upgrade" /></section>}
    {d.releases.map((r, i) => (
      <details key={r.v} className="adb adrel" open={i === 0}>
        <summary><h3>Wazo {r.v}</h3><small>{day(r.date)}</small>{r.parts.some((p) => p.l === 'Sécurité') && <span className="pill bad">Sécurité</span>}{r.before.length > 0 && <span className="pill warn">À lire avant</span>}</summary>
        {r.before.length > 0 && <Notes l="À lire avant de mettre à jour" items={r.before} warn />}
        {r.parts.map((p) => <Notes key={p.l} l={p.l} items={p.items} />)}
        {!r.before.length && !r.parts.length && <p className="mute">Pas de détail publié</p>}
        <a className="btn sm2 adgen" href={`https://beta.wazo-platform.org/release-notes/release-review-${r.v.replace('.', '')}`} target="_blank" rel="noreferrer"><ExternalLink size={14} />Notes complètes</a>
      </details>))}
  </>;
}
