// Modèle commun à tous les schémas de Telora : des blocs, chacun avec ses
// sorties ; une sortie mène (ou non) vers un autre bloc. Repris des schémas
// d'appel de Synapse, branché sur les données de Telora.
export type Ic = React.ComponentType<{ size?: number; strokeWidth?: number }>;
// Familles : entrées, conditions, distribution, personnes, fins, sorties, arrêt.
export type Fam = 'in' | 'cond' | 'dist' | 'user' | 'end' | 'out' | 'stop';
export const FAM: Record<Fam, { l: string; c: string }> = {
  in: { l: 'Entrées', c: 'var(--acc)' },
  cond: { l: 'Conditions', c: 'var(--warn)' },
  dist: { l: 'Distribution', c: 'var(--tr)' },
  user: { l: 'Personnes', c: 'var(--tu)' },
  end: { l: 'Fins', c: 'var(--ts)' },
  out: { l: 'Fins', c: 'var(--mute)' },
  stop: { l: 'Fins', c: 'var(--bad)' },
};

export type SOut = { k: string; l: string; to: string | null; need?: boolean; soft?: boolean };
export type SNode = {
  id: string; fam: Fam; icon: Ic; title: string; type: string; sum: string; outs: SOut[];
  who?: string; chg?: boolean; warn?: string; tag?: string; tagCls?: string; dot?: string;
};
// Charge utile d'un glisser depuis la palette : un élément existant ou à créer.
export type Drag = { t: string; id?: string; num?: string; nw?: boolean; l: string };
export const DND = 'application/x-telora-bloc';
export type Path = { nodes: Set<string>; edges: Set<string>; order: string[] } | null;
