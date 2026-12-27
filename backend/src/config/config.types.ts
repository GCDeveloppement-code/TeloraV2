// Modèle de configuration d'un client tel que Telora le manipule : le même que
// la maquette Version Phénix. Les identifiants viennent de Wazo (préfixés par
// type) ; un élément créé dans le brouillon a un identifiant provisoire, que la
// publication remplace par celui que Wazo attribue.
export type DestType = 'grp' | 'files' | 'svi' | 'user' | 'vm' | 'snd' | 'ext' | 'hang' | 'dir' | 'plan' | 'raw';
export interface Dest { t: DestType; id?: string; num?: string; label?: string; raw?: unknown }

export interface Grp { id: string; name: string; ext: string; strat: string; ring: number; members: string[]; vm: string; moh: string; over: Dest | null }
export interface Queue { id: string; name: string; ext: string; strat: string; max: number; pos: boolean; moh: string; agents: string[]; over: Dest | null }
export interface Ivr { id: string; name: string; ext: string; greet: string; keys: { k: string; d: Dest | null }[]; timeout: Dest | null; invalid: Dest | null }
export interface Vm { id: string; name: string; kind: 'perso' | 'grp'; ext: string; owners: string[]; mail: boolean; email: string; greet: string; ask?: boolean; attach?: boolean; del?: boolean; maxm?: number; lang?: string }
export interface Snd { id: string; name: string; kind: 'moh' | 'ann'; dur: string }
// sch : horaire que Wazo applique vraiment à ce numéro (null : aucun). Lu seulement, pour le
// diagnostic et la simulation ; la publication ne le compare pas.
export interface Num { id: string; num: string; type: string; d: Dest | null; sch?: { hor: string; closed: Dest | null } | null }
// y : année choisie. Wazo ne la connaît pas : la fermeture y revient chaque année tant qu'elle n'est pas retirée.
export interface Exc { id: string; d: string; l: string; mode: 'closed' | 'am'; y?: number }
// Période réglée dans Wazo sous une forme que Telora n'édite pas (plusieurs jours, saison, autre destination…).
export interface WazoPeriod { k: string; open: boolean; l: string; from: string; to: string; wd: number[]; md: number[]; m: number[]; d?: Dest }
// wz : périodes réglées dans Wazo, gardées à la publication ; wzx : celles à retirer.
export interface Hor { id: string; name: string; days: number[][][]; hol: string[]; exc: Exc[]; wz?: WazoPeriod[]; wzx?: string[] }
export interface UserBase { key: string; who: string; ext: string; model: string; st: string; email: string }

export interface Config {
  grp: Grp[]; files: Queue[]; svi: Ivr[]; vm: Vm[]; snd: Snd[]; nums: Num[];
  plan: { open: Dest | null; closed: Dest | null; hor: string };
  hor: Hor[];
  // Utilisateurs : la base vient de Wazo, le brouillon y superpose ses changements.
  users: UserBase[];
  // cid : numéro présenté en sortie (« default », « anonymous » ou un numéro), email, mob : mobile.
  uo: Record<string, { who?: string; ext?: string; fwd?: Dest | null; cid?: string; email?: string; mob?: string }>;
  xu: { key: string; who: string; ext: string }[];
  hid: string[];
  // Dernier modèle posé et points à reprendre avant de publier (config/templates.ts). Seulement dans un brouillon.
  tpl?: { l: string; todo: string[] };
}

export interface Meta {
  // « horaire:jj/mm » : motif et année d'une fermeture exceptionnelle.
  exc?: Record<string, string>; excY?: Record<string, number>; vmOwners?: Record<string, string[]>; grpVm?: Record<string, string>; vmGreet?: Record<string, string>;
  // Import Synapse : téléphones connus par leur MAC, créés à la publication ;
  // sites du client et site de chaque utilisateur (clé = utilisateur).
  devices?: Record<string, { mac: string; model: string; sn?: string; pos?: number; handset?: string; ipui?: string }>;
  sites?: { id: string; name: string }[];
  userSite?: Record<string, string>;
  // Dernier import Synapse : date et points à reprendre à la main.
  synapse?: { at: string; warnings: string[] };
}

export const isTemp = (id: string) => id.startsWith('new-');
