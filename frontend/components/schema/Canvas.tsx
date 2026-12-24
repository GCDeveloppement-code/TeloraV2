'use client';
// Canevas commun aux schémas : React Flow, rangement automatique ELK, positions
// retouchées à la main gardées dans ce navigateur, liens tirés d'une sortie vers
// un bloc, dépôts depuis la palette, chemin d'un appel simulé.
import '@xyflow/react/dist/style.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, BackgroundVariant, BaseEdge, Controls, MarkerType, MiniMap, ReactFlow, applyNodeChanges, getNodesBounds, getSmoothStepPath, useReactFlow,
  type Connection, type Edge, type EdgeProps, type NodeChange,
} from '@xyflow/react';
import { Bloc, type BlocNode } from './Bloc';
import { ranger } from './geo';
import { DND, FAM, type Drag, type Path, type SNode } from './types';

// Lien : trait lisse ; sur le chemin simulé, un point parcourt le trait.
type FluxData = { run: number | null; fresh: boolean };
function Flux(p: EdgeProps<Edge<FluxData>>) {
  const [d] = getSmoothStepPath({ sourceX: p.sourceX, sourceY: p.sourceY, targetX: p.targetX, targetY: p.targetY, sourcePosition: p.sourcePosition, targetPosition: p.targetPosition, borderRadius: 10, offset: 18 });
  const run = p.data?.run;
  return (<>
    <BaseEdge id={p.id} path={d} markerEnd={p.markerEnd} style={p.style} className={p.data?.fresh ? 'sx-fresh' : ''} interactionWidth={18} />
    {run !== null && run !== undefined && (
      <circle r="4.5" className="sx-sig"><animateMotion dur="1.1s" begin={`${run * 0.35}s`} repeatCount="indefinite" path={d} /></circle>)}
  </>);
}
const nodeTypes = { bloc: Bloc };
const edgeTypes = { flux: Flux };

export type Pos = Record<string, { x: number; y: number }>;
const readPos = (k: string): Pos => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
const writePos = (k: string, p: Pos) => { try { localStorage.setItem(k, JSON.stringify(p)); } catch { /* stockage indisponible */ } };

export type CanvasProps = {
  nodes: SNode[]; ro?: boolean; sel: string | null; selOut?: string | null; path?: Path; store: string; night: boolean;
  fit?: number; arrange?: number; gap?: number; mini?: boolean; flash?: string | null; place?: (nodes: SNode[]) => Pos;
  onSel: (id: string | null) => void; onOut?: (id: string, out: string) => void;
  onLink?: (id: string, out: string, to: string | null) => void; onDrop?: (id: string | null, out: string | null, d: Drag) => void;
  accept?: (id: string, out: string, d: Drag) => boolean;
};

export function Canvas(P: CanvasProps) {
  const rf = useReactFlow();
  const key = `telora.pos.${P.store}`;
  const [lay, setLay] = useState<Pos | null>(null);
  const man = useRef<Pos>({});
  const seen = useRef<Set<string> | null>(null);
  // Structure du graphe : un changement relance le rangement.
  const sig = useMemo(() => P.nodes.map((n) => `${n.id}[${n.outs.map((o) => `${o.k}>${o.to ?? ''}`).join(',')}]`).join('|'), [P.nodes]);
  const [arr, setArr] = useState(0);
  useEffect(() => { man.current = readPos(key); }, [key]);
  useEffect(() => {
    if (P.arrange) { man.current = {}; writePos(key, {}); setArr((n) => n + 1); }
  }, [P.arrange, key]);
  useEffect(() => {
    let live = true;
    const ns = P.nodes.map((n) => ({ id: n.id, outs: n.outs.map((o) => o.k) }));
    const es = P.nodes.flatMap((n) => n.outs.filter((o) => o.to).map((o) => ({ id: `${n.id}::${o.k}`, s: n.id, o: o.k, t: o.to! })));
    if (P.place) { setLay(P.place(P.nodes)); return; }
    ranger(ns, es, P.gap).then((m) => { if (live) setLay(Object.fromEntries(m)); }).catch(() => live && setLay({}));
    return () => { live = false; };
  }, [sig, arr]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = useRef(true);
  useEffect(() => {
    if (!lay) return;
    const t = setTimeout(() => {
      const ns = rf.getNodes(); const el = document.querySelector<HTMLElement>(`[data-sx="${P.store}"]`);
      if (!ns.length || !el) return;
      const b = getNodesBounds(ns); const W = el.clientWidth; const H = el.clientHeight; const pad = 28;
      const z = Math.min(1, (W - pad * 2) / b.width, (H - pad * 2) / b.height);
      const dur = first.current ? 0 : 420;
      // Lisible avant tout : sous 90 %, on garde 90 % et on cale le début du schéma à gauche.
      if (z >= 0.9) rf.fitView({ padding: 0.12, maxZoom: 1, duration: dur });
      else { const zz = 0.9; rf.setViewport({ x: pad + 36 - b.x * zz, y: Math.max(pad, (H - b.height * zz) / 2) - b.y * zz, zoom: zz }, { duration: dur }); }
    }, 40);
    first.current = false;
    return () => clearTimeout(t);
  }, [lay, P.fit, rf]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bloc choisi : il reste visible à côté de ses réglages, sans changer le zoom.
  useEffect(() => {
    if (!P.sel || !lay || P.path) return;
    const t = setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-sx="${P.store}"]`), n = rf.getNode(P.sel!); if (!el || !n) return;
      const v = rf.getViewport(), m = 24, w = (n.measured?.width ?? 220) * v.zoom, h = (n.measured?.height ?? 120) * v.zoom, x = n.position.x * v.zoom + v.x, y = n.position.y * v.zoom + v.y;
      const slide = (p: number, len: number, room: number) => (p < m ? m - p : p + len > room - m ? Math.max(m - p, room - m - p - len) : 0);
      const dx = slide(x, w, el.clientWidth), dy = slide(y, h, el.clientHeight);
      if (dx || dy) rf.setViewport({ x: v.x + dx, y: v.y + dy, zoom: v.zoom }, { duration: 260 });
    }, 90);
    return () => clearTimeout(t);
  }, [P.sel, lay, rf]); // eslint-disable-line react-hooks/exhaustive-deps

  // Simulation : le canevas suit le trajet de l'appel.
  useEffect(() => {
    if (!P.path || !lay) return;
    const ids = [...P.path.nodes].map((id) => ({ id }));
    const t = setTimeout(() => {
      rf.fitView({ nodes: ids, padding: 0.1, maxZoom: 1, minZoom: 0.45, duration: 500 });
    }, 80);
    return () => clearTimeout(t);
  }, [P.path, lay, rf]);
  const onDropOn = useCallback((id: string, out: string | null, d: Drag) => P.onDrop?.(id, out, d), [P]);
  const built = useMemo<BlocNode[]>(() => {
    if (!lay) return [];
    return P.nodes.map((n, i) => ({
      id: n.id, type: 'bloc' as const, position: man.current[n.id] ?? lay[n.id] ?? { x: i * 30, y: i * 30 }, selected: P.sel === n.id,
      data: {
        n, ro: !!P.ro, sel: P.sel === n.id, selOut: P.selOut && P.selOut.startsWith(`${n.id}::`) ? P.selOut.slice(n.id.length + 2) : null,
        path: !!P.path?.nodes.has(n.id), dim: !!P.path && !P.path.nodes.has(n.id), flash: P.flash === n.id,
        accept: (o: string, d: Drag) => (P.accept ? P.accept(n.id, o, d) : true), onOut: (o: string) => P.onOut?.(n.id, o), onDrop: (o: string | null, d: Drag) => onDropOn(n.id, o, d),
      },
    }));
  }, [P.nodes, P.sel, P.selOut, P.path, P.flash, P.ro, P.accept, P.onOut, lay, onDropOn]); // eslint-disable-line react-hooks/exhaustive-deps
  const [nodes, setNodes] = useState<BlocNode[]>([]);
  useEffect(() => {
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return built.map((n) => { const p = old.get(n.id); return p ? { ...n, measured: p.measured, position: p.dragging ? p.position : n.position, dragging: p.dragging } : n; });
    });
  }, [built]);
  const edges = useMemo<Edge<FluxData>[]>(() => {
    const ids = new Set(P.nodes.map((n) => n.id));
    const was = seen.current; const now = new Set<string>();
    const out = P.nodes.flatMap((n) => n.outs.filter((o) => o.to && ids.has(o.to)).map((o) => {
      const id = `${n.id}::${o.k}`; now.add(id);
      const on = !!P.path?.edges.has(id);
      const col = on ? 'var(--acc)' : FAM[n.fam].c;
      return {
        id, source: n.id, sourceHandle: o.k, target: o.to!, targetHandle: 'in', type: 'flux', deletable: !P.ro && !o.soft,
        data: { run: on ? P.path!.order.indexOf(id) : null, fresh: !!was && !was.has(id) },
        style: { stroke: col, strokeWidth: on ? 2.6 : 1.75, opacity: P.path && !on ? 0.22 : o.soft ? 0.55 : 1, strokeDasharray: o.soft ? '5 5' : undefined },
        markerEnd: { type: MarkerType.ArrowClosed, color: col, width: 16, height: 16 },
      };
    }));
    seen.current = now;
    return out;
  }, [P.nodes, P.path, P.ro]);

  const onNodesChange = useCallback((c: NodeChange<BlocNode>[]) => setNodes((n) => applyNodeChanges(c.filter((x) => x.type !== 'select' && x.type !== 'remove'), n)), []);
  const onConnect = useCallback((c: Connection) => { if (!P.ro && c.sourceHandle && c.source !== c.target) P.onLink?.(c.source, c.sourceHandle, c.target); }, [P]);
  const pending = useRef<{ id: string; out: string } | null>(null);

  return (
    <ReactFlow<BlocNode, Edge<FluxData>>
      data-sx={P.store} nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      onNodesChange={onNodesChange} onConnect={onConnect}
      onConnectStart={(_, p) => { pending.current = p.nodeId && p.handleId && p.handleType === 'source' ? { id: p.nodeId, out: p.handleId } : null; }}
      onConnectEnd={(_, st) => { const p = pending.current; pending.current = null; if (p && !st.isValid && !P.ro) P.onOut?.(p.id, p.out); }}
      onEdgesDelete={(es) => { if (!P.ro) es.forEach((e) => e.sourceHandle && P.onLink?.(e.source, e.sourceHandle, null)); }}
      onNodeClick={(_, n) => P.onSel(n.id)} onPaneClick={() => P.onSel(null)}
      onNodeDragStop={(_, __, moved) => { moved.forEach((n) => { man.current[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) }; }); writePos(key, man.current); }}
      onDragOver={(e) => { if (!P.ro && e.dataTransfer.types.includes(DND)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={(e) => { const raw = e.dataTransfer.getData(DND); if (!raw || P.ro) return; e.preventDefault(); P.onDrop?.(null, null, JSON.parse(raw) as Drag); }}
      isValidConnection={(c) => c.source !== c.target}
      nodesConnectable={!P.ro} edgesFocusable={!P.ro} deleteKeyCode={P.ro ? null : ['Delete', 'Backspace']}
      snapToGrid snapGrid={[8, 8]} minZoom={0.2} maxZoom={1.6}
      colorMode={P.night ? 'dark' : 'light'} proOptions={{ hideAttribution: true }} panOnScroll={false} zoomOnDoubleClick={false}
    >
      <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
      <Controls showInteractive={false} position="bottom-left" />
      {P.mini && <MiniMap pannable zoomable position="bottom-right" style={{ width: 150, height: 96 }} nodeColor={(n) => FAM[(n as BlocNode).data.n.fam].c} nodeBorderRadius={6} />}
    </ReactFlow>
  );
}
