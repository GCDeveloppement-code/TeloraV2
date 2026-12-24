// Modèles d'installation : types et petites fonctions communes à la création d'un client,
// à sa fiche et à la page Admin. Le serveur pose le modèle (backend/src/config/templates.ts).
export type TDest = { t: 'grp' | 'files' | 'svi' | 'vm' | 'role' | 'ext' | 'hang'; id?: string; num?: string } | null;
export interface TRole { id: string; name: string; n: number }
export interface TGrp { id: string; name: string; strat: string; ring: number; roles: string[]; over: TDest }
export interface TFile { id: string; name: string; strat: string; max: number; pos: boolean; roles: string[]; over: TDest }
export interface TSvi { id: string; name: string; say: string; keys: { k: string; d: TDest }[]; timeout: TDest; invalid: TDest }
export interface TVm { id: string; name: string; roles: string[] }
export interface Template { id: string; l: string; roles: TRole[]; grp: TGrp[]; files: TFile[]; svi: TSvi[]; vm: TVm[]; hor: { name: string; days: [number, number][][]; hol: boolean }; plan: { open: TDest; closed: TDest } }

export interface PRow { id: number; who: string; role: string; ext: string }
export interface Pick { tpl: string; rows: PRow[]; roles: Record<string, string>; wire: boolean }

let seq = 0;
export const row = (role = '', who = '', ext = ''): PRow => ({ id: ++seq, who, role, ext });
const norm = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Changer de modèle garde les personnes déjà saisies ; les lignes vides suivent les rôles du nouveau modèle.
export function switchTo(T: Template | undefined, p: Pick, blanks = true): Pick {
  const has = (r: string) => !!T?.roles.some((x) => x.id === r), first = T?.roles[0]?.id ?? '';
  const kept = p.rows.filter((r) => r.who.trim()).map((r) => ({ ...r, role: has(r.role) ? r.role : first }));
  const add = blanks ? (T?.roles ?? []).flatMap((r) => Array.from({ length: Math.max(0, r.n - kept.filter((k) => k.role === r.id).length) }, () => row(r.id))) : [];
  return { ...p, tpl: T?.id ?? '', rows: [...kept, ...add], roles: Object.fromEntries(Object.entries(p.roles).filter(([, r]) => has(r))) };
}
// Liste collée depuis un tableur : un nom par ligne, avec s'ils y sont le numéro interne et le rôle.
export function pasted(text: string, T: Template, role: string): PRow[] {
  return text.split(/\r?\n/).map((l) => l.split(/[\t;]/).map((x) => x.trim()).filter(Boolean)).filter((c) => c.length).map((c) => {
    const ext = c.find((x) => /^\d{2,6}$/.test(x)) ?? '', r = T.roles.find((x) => c.some((y) => norm(y) === norm(x.name)));
    return row(r?.id ?? role, c.filter((x) => x !== ext && !(r && norm(x) === norm(r.name))).join(' ').slice(0, 120), ext);
  }).filter((r) => r.who);
}
export const people = (p: Pick) => [...Object.entries(p.roles).filter(([, r]) => r).map(([key, role]) => ({ key, role })), ...p.rows.filter((r) => r.who.trim()).map((r) => ({ who: r.who.trim(), role: r.role, ext: r.ext || undefined }))];
const n = (x: number, l: string, p = `${l}s`) => (x ? `${x}\u00a0${x > 1 ? p : l}` : '');
export const summary = (T: Template) => [n(T.grp.length, 'groupe'), n(T.files.length, 'file'), n(T.svi.length, 'menu'), n(T.vm.length, 'messagerie')].filter(Boolean).join(', ') || 'Vide';
