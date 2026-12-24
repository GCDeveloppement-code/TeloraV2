'use client';
// Admin > Mise à jour Wazo : d'où on part, où on va, et ce que change chaque version.
import { useEffect, useRef, useState } from 'react';
import { ChevronRight, ExternalLink, Loader2, RefreshCw, ShieldCheck, TriangleAlert } from '@/components/icons';
import { api } from '@/lib/api';
import { setData, useApi } from '@/lib/cache';
import { LGroup, LHead, LP, LRow } from '@/components/lp/ListPanel';
import { when } from './fields';
import { Wait } from './sections';
import { UPGRADE, UpgradeForm, UpgradeStatus, type Upgrade } from './WazoUpgrade';

interface Note { k: string; t: string; fr?: boolean }
interface Release { v: string; date: string; before: Note[]; parts: { l: string; items: Note[] }[] }
export interface Update { installed: string | null; latest: string | null; checkedAt: string | null; error: string | null; state: 'inconnu' | 'version' | 'retard' | 'ajour'; releases: Release[]; todo: string[]; partial: boolean }
export const UPDATE = '/admin/update';
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const SECU = 'Sécurité';

function Detail({ r }: { r: Release }) {
  const tabs = [...(r.before.length ? [{ l: 'À lire avant', items: r.before }] : []), ...r.parts];
  const [at, setAt] = useState(tabs[0]?.l); const cur = tabs.find((t) => t.l === at);
  return <>
    <LHead big={null} kind={day(r.date)} title={`Wazo ${r.v}`} state={<a className="btn sm2 mua" href={`https://beta.wazo-platform.org/release-notes/release-review-${r.v.replace('.', '')}`} target="_blank" rel="noreferrer"><ExternalLink size={14} />Notes de Wazo</a>} />
    {tabs.length > 0 && <div className="much" role="group" aria-label="Type de changement">{tabs.map((t) => <button key={t.l} type="button" className={`chip pick ${t.l === at ? 'on' : ''}`} aria-pressed={t.l === at} onClick={() => setAt(t.l)}>{t.l === 'À lire avant' ? <TriangleAlert size={14} /> : t.l === SECU ? <ShieldCheck size={14} /> : null}{t.l}<b className="num">{t.items.length}</b></button>)}</div>}
    {cur ? <ul className="muo" key={cur.l}>{cur.items.map((n, i) => <li key={i}><b>{n.k !== cur.items[i - 1]?.k && n.k}</b><span lang={n.fr ? undefined : 'en'}>{n.t}</span></li>)}</ul> : <p className="mute mun">Aucun détail publié</p>}
  </>;
}

export function WazoUpdate({ say }: { say: (t: string) => void }) {
  const { data: d, error, reload } = useApi<Update>(UPDATE, { fresh: 10000 }); const { data: g } = useApi<Upgrade>(UPGRADE, { every: 5000 }); const [busy, setBusy] = useState(false); const [how, setHow] = useState(false); const [sel, setSel] = useState<string | null>(null);
  // Fin de la mise à jour : la version installée a changé.
  const end = g?.last?.at, seen = useRef<string | undefined>(undefined);
  useEffect(() => { if (!g) return; if (seen.current !== undefined && seen.current !== (end ?? '')) reload().catch(() => null); seen.current = end ?? ''; }, [g, end, reload]);
  if (!d) return error ? <p className="err">{error}</p> : <Wait />;
  const check = async () => { setBusy(true); try { const r = await api<Update>(UPDATE, { method: 'POST' }); setData(UPDATE, r); if (!r.error) say('Vérification faite'); } catch (x: any) { say(x.message); } setBusy(false); };
  const run = g?.run; const late = d.state === 'retard' && !run, n = d.todo.length; const r = d.releases.find((x) => x.v === sel) ?? d.releases[0];
  const [tone, txt] = run ? ['warn', 'Mise à jour en cours'] : late ? ['warn', `${d.partial ? 'Au moins ' : ''}${n} version${n > 1 ? 's' : ''} de retard`] : d.state === 'ajour' ? ['ok', 'À jour'] : d.state === 'version' ? ['bad', 'Wazo injoignable, version installée inconnue'] : ['warn', 'Pas encore vérifié'];
  const row = (x: Release, i: number) => <LRow key={x.v} i={i} on={x.v === r?.v} onClick={() => setSel(x.v)} icon={x.parts.some((p) => p.l === SECU) ? <ShieldCheck size={16} aria-label="Correctifs de sécurité" /> : <RefreshCw size={16} />} title={x.v} sub={day(x.date)} />;
  const old = d.releases.filter((x) => !d.todo.includes(x.v)).slice(0, 3);
  return <>
    <section className="adb muh">
      <div className="mut">
        <span><small>Installée</small><b>{run?.from ?? d.installed ?? '?'}</b></span>
        {(late || run || d.state === 'version') && <><ChevronRight size={26} /><span className="to"><small>Disponible</small><b>{run?.to ?? d.latest}</b></span></>}
      </div>
      <div className="mus"><span className={`pill ${tone}`}>{txt}</span><small>{d.checkedAt ? `Vérifié le ${when(d.checkedAt).replace(' ', ' à ')}, puis le 2 du mois à 9 h` : 'Le 2 du mois à 9 h'}</small>{d.error && <small className="ade" role="alert">{d.error}</small>}</div>
      <div className="mub"><button className="btn" onClick={check} disabled={busy || !!run}>{busy ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}Vérifier maintenant</button>
        {late && !g?.plan && <button className="btn pri" aria-expanded={how} aria-controls="maj-form" disabled={!g?.ready} onClick={() => setHow(!how)}>Mettre à jour</button>}</div>
      {late && g && !g.ready && <p className="mux ade">Le service de mise à jour du serveur ne répond pas</p>}
      {g && <UpgradeStatus u={g} say={say} />}
      {late && how && g?.ready && !g.plan && <UpgradeForm to={d.latest!} done={() => setHow(false)} say={say} />}
    </section>
    {r && <LP narrow panelKey={r.v} panel={<Detail key={r.v} r={r} />}
      list={<>{n > 0 && <LGroup label="À installer" n={n} />}{d.releases.filter((x) => d.todo.includes(x.v)).map(row)}{old.length > 0 && <LGroup label={d.state === 'version' ? 'Versions publiées' : 'Déjà installées'} />}{old.map(row)}</>} />}
  </>;
}
