// Géométrie fixe des blocs : le rangement automatique place les sorties au pixel
// près (même principe que les schémas d'appel de Synapse).
export const BLOC = { w: 248, head: 50, sum: 40, pad: 6, row: 28 };

export const hBloc = (n: number) => BLOC.head + BLOC.sum + (n ? BLOC.pad * 2 + n * BLOC.row : BLOC.pad);
export const yOut = (i: number) => BLOC.head + BLOC.sum + BLOC.pad + i * BLOC.row + BLOC.row / 2;

export type LayNode = { id: string; outs: string[] };
export type LayEdge = { id: string; s: string; o: string; t: string };

// Rangement de gauche à droite, une colonne par étape, sorties dans l'ordre du
// bloc (ELK, algorithme « layered »). ELK est chargé à la première utilisation.
export async function ranger(nodes: LayNode[], edges: LayEdge[], gap = 96): Promise<Map<string, { x: number; y: number }>> {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const elk = new ELK();
  const ids = new Set(nodes.map((n) => n.id));
  const res = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.spacing.nodeNode': '28',
      'elk.layered.spacing.nodeNodeBetweenLayers': String(gap),
      'elk.layered.spacing.edgeNodeBetweenLayers': '24',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.separateConnectedComponents': 'true',
      'elk.spacing.componentComponent': '56',
    },
    children: nodes.map((n) => ({
      id: n.id,
      width: BLOC.w,
      height: hBloc(n.outs.length),
      layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
      ports: [
        { id: `${n.id}::in`, x: 0, y: BLOC.head / 2, width: 1, height: 1, layoutOptions: { 'elk.port.side': 'WEST' } },
        ...n.outs.map((o, i) => ({ id: `${n.id}::${o}`, x: BLOC.w, y: yOut(i), width: 1, height: 1, layoutOptions: { 'elk.port.side': 'EAST' } })),
      ],
    })),
    edges: edges.filter((e) => ids.has(e.s) && ids.has(e.t) && e.s !== e.t).map((e) => ({ id: e.id, sources: [`${e.s}::${e.o}`], targets: [`${e.t}::in`] })),
  });
  const out = new Map<string, { x: number; y: number }>();
  for (const c of res.children ?? []) out.set(c.id, { x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0) });
  return out;
}
