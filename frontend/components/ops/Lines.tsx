'use client';
// Lignes SIP : qui (utilisateur) utilise quelle ligne (compte SIP) sur quel
// poste. Même schéma en blocs que le plan d'appel, plus la liste. Un compte GC
// ouvre l'avancé d'une ligne (LineSip) en cliquant sur la ligne.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { ChevronRight, List, Loader2, Network, Phone, RefreshCw, SlidersHorizontal, Workflow } from 'lucide-react';
import { api } from '@/lib/api';
import { hueOf, iniOf } from '@/components/services/engine';
import { Canvas } from '@/components/schema/Canvas';
import { BLOC, hBloc } from '@/components/schema/geo';
import type { SNode } from '@/components/schema/types';
import { LineSipEd } from './LineSip';

type Line = { lineId: number; who: string; sip: string; ext: string; ctx: string; codec: string; st: 'ok' | 'off' | 'fail' | 'none'; model: string };
const ST: Record<Line['st'], [string, string]> = { ok: ['Enregistré', 'ok'], off: ['Hors ligne', 'bad'], fail: ['En échec', 'bad'], none: ['Sans poste', 'idle'] };

export function Lines({ id, night, onPoste, isGc = false, say = () => undefined }: { id: string; night: boolean; onPoste: (ext: string) => void; isGc?: boolean; say?: (t: string) => void }) {
  const [edit, setEdit] = useState<number | null>(null);
  const [d, setD] = useState<{ lines: Line[] } | null>(null);
  const [err, setErr] = useState('');
  const [view, setView] = useState<'sch' | 'list'>(() => (typeof window !== 'undefined' && window.innerWidth < 700 ? 'list' : 'sch'));
  const [sel, setSel] = useState<string | null>(null);
  const load = useCallback(() => api<{ lines: Line[] }>(`/clients/${id}/ops/lines`).then((r) => { setD(r); setErr(''); }).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  const nodes = useMemo<SNode[]>(() => (d?.lines ?? []).flatMap((l) => [
    { id: `u:${l.lineId}`, fam: 'user', icon: Phone, who: l.who, title: l.who, type: 'Utilisateur', sum: `Numéro interne ${l.ext}`, outs: [{ k: 'l', l: 'Sa ligne', to: `l:${l.lineId}` }] },
    { id: `l:${l.lineId}`, fam: 'dist', icon: Network, title: `Ligne ${l.ext}`, type: `Compte SIP · ${l.sip}`, sum: `Contexte ${l.ctx} · ${l.codec}`, outs: [{ k: 'p', l: l.st === 'none' ? 'Aucun poste' : 'Son poste', to: l.st === 'none' ? null : `p:${l.lineId}`, need: false }] },
    ...(l.st === 'none' ? [] : [{ id: `p:${l.lineId}`, fam: (l.st === 'ok' ? 'end' : 'stop') as SNode['fam'], icon: Phone, title: l.model || 'Poste', type: `Poste ${l.ext}`, sum: ST[l.st][0], outs: [], tag: ST[l.st][0], tagCls: ST[l.st][1], dot: 'live' }]),
  ]), [d]);

  if (err) return <p className="err">{err}</p>;
  if (!d) return <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture dans Wazo…</p>;
  // Trois colonnes alignées : une ligne SIP par rangée.
  const place = (ns: SNode[]) => Object.fromEntries(ns.map((n) => {
    const i = d.lines.findIndex((l) => n.id.endsWith(`:${l.lineId}`)); const c = n.id[0] === 'u' ? 0 : n.id[0] === 'l' ? 1 : 2;
    return [n.id, { x: c * (BLOC.w + 72), y: i * (hBloc(1) + 26) + (c === 2 ? 8 : 0) }];
  }));
  const h = Math.min(760, Math.max(380, d.lines.length * (hBloc(1) + 30) + 60));
  const pick = (n: string | null) => {
    setSel(n);
    if (n?.startsWith('p:')) { const l = d.lines.find((x) => `p:${x.lineId}` === n); if (l) onPoste(l.ext); }
    if (isGc && n?.startsWith('l:')) setEdit(Number(n.slice(2)));
  };

  return (
    <div className="sx">
      <div className="sx-bar">
        <span className="seg sx-views" role="tablist" aria-label="Affichage">
          {([['sch', 'Schéma', Workflow], ['list', 'Liste', List]] as const).map(([v, l, I]) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}><I size={14} />{l}</button>))}
        </span>
        <span className="mute sx-cnt"><b className="num">{d.lines.length}</b> ligne{d.lines.length > 1 ? 's' : ''}</span>
        <span className="xsp" />
        <button className="btn ghost sm2" onClick={() => load()} aria-label="Relire dans Wazo"><RefreshCw size={14} />Relire</button>
      </div>
      {d.lines.length === 0 ? <p className="mute empty2">Aucune ligne pour ce client.</p> : view === 'sch' ? (
        <div className="sx-main ro" style={{ height: h }}>
          <div className="sx-cv"><ReactFlowProvider>
            <Canvas nodes={nodes} ro night={night} store={`lines.${id}`} sel={sel} onSel={pick} place={place} />
          </ReactFlowProvider></div>
        </div>
      ) : (
        <div className="lt sx-lines" role="table" aria-label="Lignes SIP">
          <div className="xr lh" role="row"><span role="columnheader">Utilisateur</span><span role="columnheader">Ligne</span><span role="columnheader">Compte SIP</span><span role="columnheader">Contexte et codecs</span><span role="columnheader">Poste</span></div>
          <div className="stg">{d.lines.map((l) => (
            <div className="xr" role="row" key={l.lineId}>
              <span role="cell" data-l="Utilisateur" className="sx-lu"><span className={`av ${hueOf(l.who)}`}>{iniOf(l.who)}</span><b>{l.who}</b></span>
              <span role="cell" data-l="Ligne" className="mono">{isGc ? <button className="sx-edit" onClick={() => setEdit(l.lineId)} aria-label={`Réglages avancés de la ligne ${l.ext}`}><b>{l.ext}</b><SlidersHorizontal size={13} /></button> : l.ext}</span>
              <span role="cell" data-l="Compte SIP" className="mono">{l.sip}</span>
              <span role="cell" data-l="Contexte et codecs"><small className="mute">{l.ctx} · {l.codec}</small></span>
              <span role="cell" data-l="Poste">{l.st === 'none' ? <span className="mute">Sans poste</span>
                : <button className="sx-to" onClick={() => onPoste(l.ext)}><span className={`dot ${l.st}`} />{l.model || 'Poste'}<ChevronRight size={13} /></button>}</span>
            </div>))}</div>
        </div>)}
      {edit !== null && <LineSipEd id={id} lineId={edit} say={say} close={() => setEdit(null)} onSaved={load} />}
    </div>
  );
}
