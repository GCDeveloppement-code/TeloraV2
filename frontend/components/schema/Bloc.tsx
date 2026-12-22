'use client';
// Un bloc du schéma : en-tête (pastille de famille, nom, type), résumé sur deux
// lignes, puis une ligne par sortie avec sa poignée à droite. Une sortie non
// branchée et obligatoire est en rouge. On peut lâcher un élément de la palette
// sur une sortie (ou sur le bloc : première sortie libre).
import { memo, useState } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { AlertTriangle, CornerDownRight } from '@/components/icons';
import { hueOf, iniOf } from '@/components/services/engine';
import { BLOC, hBloc } from './geo';
import { DND, FAM, type Drag, type SNode } from './types';

// Élément en cours de glisser depuis la palette (le contenu de dataTransfer
// n'est lisible qu'au moment du dépôt).
export const dragNow: { d: Drag | null } = { d: null };

export type BlocData = {
  n: SNode; ro: boolean; sel: boolean; selOut: string | null; path: boolean; dim: boolean; flash: boolean;
  accept: (out: string, d: Drag) => boolean; onOut: (out: string) => void; onDrop: (out: string | null, d: Drag) => void;
};
export type BlocNode = Node<BlocData, 'bloc'>;

function BlocImpl({ data, selected }: NodeProps<BlocNode>) {
  const { n, ro, selOut, path, dim, flash } = data;
  const [hot, setHot] = useState<string | null>(null);
  const c = FAM[n.fam].c;
  const I = n.icon ?? CornerDownRight;
  const free = n.outs.find((o) => !o.to) ?? n.outs[0];
  const over = (k: string | null) => (e: React.DragEvent) => {
    const d = dragNow.d; const out = k ?? free?.k;
    if (ro || !d || !out || !e.dataTransfer.types.includes(DND) || !data.accept(out, d)) return;
    e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'link';
    if (hot !== (k ?? '*')) setHot(k ?? '*');
  };
  const drop = (k: string | null) => (e: React.DragEvent) => {
    const raw = e.dataTransfer.getData(DND); const out = k ?? free?.k;
    setHot(null);
    if (ro || !raw || !out) return;
    e.preventDefault(); e.stopPropagation();
    data.onDrop(out, JSON.parse(raw) as Drag);
  };
  return (
    <div className={`sb ${selected || data.sel ? 'on' : ''} ${path ? 'path' : ''} ${dim ? 'dim' : ''} ${n.chg ? 'chg' : ''} ${flash ? 'flash' : ''} ${hot === '*' ? 'hot' : ''}`}
      style={{ width: BLOC.w, height: hBloc(n.outs.length), ['--tc' as string]: c }}
      onDragOver={over(null)} onDragLeave={() => setHot(null)} onDrop={drop(null)}>
      <Handle type="target" position={Position.Left} id="in" isConnectable={!ro} style={{ top: BLOC.head / 2 }} className="sb-in" />
      <div className="sb-h" style={{ height: BLOC.head }}>
        {n.who ? <span className={`av ${hueOf(n.who)}`}>{iniOf(n.who)}</span> : <span className="sb-ic"><I size={15} /></span>}
        <span className="sb-t"><b title={n.title}>{n.title}</b><small>{n.type}</small></span>
        {n.chg && <span className="sb-chg" title="Modifié dans le brouillon" />}
        {n.warn && <span className="sb-w" title={n.warn}><AlertTriangle size={11} /></span>}
        {n.tag && <span className={`sb-tag ${n.tagCls ?? ''}`}>{n.dot && <i />}{n.tag}</span>}
      </div>
      <div className="sb-s" style={{ height: BLOC.sum }}>{n.sum || <em>À compléter</em>}</div>
      {n.outs.length > 0 && (
        <div className="sb-o" style={{ paddingTop: BLOC.pad, paddingBottom: BLOC.pad }}>
          {n.outs.map((o) => (
            <div key={o.k} className={`sb-r ${o.to ? (o.soft ? 'soft' : 'ok') : o.need ? 'need' : 'opt'} ${selOut === o.k ? 'on' : ''} ${hot === o.k ? 'hot' : ''}`} style={{ height: BLOC.row }}
              onDragOver={over(o.k)} onDragLeave={(e) => { e.stopPropagation(); setHot(null); }} onDrop={drop(o.k)}>
              <button type="button" className="sb-rb nodrag" onClick={(e) => { e.stopPropagation(); data.onOut(o.k); }} title={ro ? o.l : `${o.l} : choisir la destination`}>{o.l}</button>
              <Handle type="source" position={Position.Right} id={o.k} isConnectable={!ro} className="sb-out" />
            </div>))}
        </div>)}
    </div>
  );
}
export const Bloc = memo(BlocImpl);
