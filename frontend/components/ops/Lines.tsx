'use client';
// Lignes SIP : qui (utilisateur) utilise quelle ligne (compte SIP) sur quel
// poste. Même schéma en blocs que le plan d'appel, plus la liste. Un compte GC
// ouvre l'avancé d'une ligne (LineSip) en cliquant sur la ligne.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { ChevronRight, List, Loader2, Network, Phone, RefreshCw, SlidersHorizontal, Workflow } from '@/components/icons';
import { api } from '@/lib/api';
import { hueOf, iniOf } from '@/components/services/engine';
import { Canvas } from '@/components/schema/Canvas';
import { BLOC, hBloc } from '@/components/schema/geo';
import type { SNode } from '@/components/schema/types';
import { LineSipEd } from './LineSip';
import { LHead, LP, LRow, LSec } from '@/components/lp/ListPanel';
import { Steps } from './OpsTab';

type Line = { lineId: number; who: string; sip: string; ext: string; ctx: string; codec: string; st: 'ok' | 'off' | 'fail' | 'none'; model: string };
const ST: Record<Line['st'], [string, string]> = { ok: ['Enregistré', 'ok'], off: ['Hors ligne', 'bad'], fail: ['En échec', 'bad'], none: ['Sans poste', 'idle'] };

export function Lines({ id, night, onPoste, isGc = false, say = () => undefined }: { id: string; night: boolean; onPoste: (ext: string) => void; isGc?: boolean; say?: (t: string) => void }) {
  const [edit, setEdit] = useState<number | null>(null);
  const [d, setD] = useState<{ lines: Line[] } | null>(null);
  const [err, setErr] = useState('');
  const [view, setView] = useState<'sch' | 'list'>('list');
  const [cur, setCur] = useState<number | null>(null);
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
          {([['list', 'Liste', List], ['sch', 'Schéma', Workflow]] as const).map(([v, l, I]) => (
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
      ) : (() => {
        const l = d.lines.find((x) => x.lineId === cur) ?? d.lines[0];
        return <LP panelKey={l.lineId}
          list={d.lines.map((x, i) => <LRow key={x.lineId} i={i} on={x.lineId === l.lineId} onClick={() => setCur(x.lineId)} who={x.who} title={`Ligne ${x.ext}, ${x.who}`} sub={`${x.sip} · ${ST[x.st][0]}`} subTone={x.st === 'off' || x.st === 'fail' ? 'bad' : undefined} dot={x.st === 'none' ? '' : x.st} />)}
          panel={<>
            <LHead big={<span className="lic big"><Network size={21} /></span>} kind={`Compte SIP · ${l.sip}`} title={`Ligne ${l.ext}`}
              state={<>{isGc && <button className="btn sm2" onClick={() => setEdit(l.lineId)} aria-label={`Réglages avancés de la ligne ${l.ext}`}><SlidersHorizontal size={14} />Réglages avancés</button>}<span className="st"><span className={`dot ${l.st}`} />{ST[l.st][0]}</span></>} />
            <div className="lbody">
              <LSec wide label="Qui, quelle ligne, quel poste"><Steps steps={[{ t: 'Utilisateur', l: l.who, s: `interne ${l.ext}` }, { t: 'Ligne', l: `Compte ${l.sip}`, s: `${l.ctx} · ${l.codec}` }, { t: 'Poste', l: l.st === 'none' ? 'Aucun poste' : (l.model || 'Poste'), s: ST[l.st][0], end: true }]} /></LSec>
              <LSec wide><dl className="lkv"><dt>Compte SIP</dt><dd className="mono">{l.sip}</dd><dt>Contexte</dt><dd>{l.ctx}</dd><dt>Codecs</dt><dd>{l.codec}</dd><dt>Poste</dt><dd>{l.st === 'none' ? 'Sans poste' : l.model || 'Poste'}</dd></dl>
                {l.st !== 'none' && <div className="lacts"><button className="btn" onClick={() => onPoste(l.ext)}><Phone size={15} />Voir le poste</button></div>}</LSec>
            </div></>} />;
      })()}
      {edit !== null && <LineSipEd id={id} lineId={edit} say={say} close={() => setEdit(null)} onSaved={load} />}
    </div>
  );
}
