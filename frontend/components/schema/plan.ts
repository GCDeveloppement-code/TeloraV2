// Plan d'appel en blocs : numéros entrants, horaires, puis chaque service
// relié (groupe, file, SVI, personne, boîte vocale, annonce, fin). Lu dans le
// brouillon du moteur (SX.g), écrit par ses actions : rien ne part chez Wazo
// avant « Publier ».
import {
  BookUser, Clock, ExternalLink, Grid3x3, ListOrdered, Megaphone, PhoneIncoming, PhoneOff, Settings2, User, Users, Voicemail,
} from '@/components/icons';
import type { Drag, Fam, Ic, Path, SNode, SOut } from './types';

export type Dest = { t: string; id?: string; num?: string; label?: string } | null;
const plural = (n: number, s: string) => `${n} ${s}${n > 1 ? 's' : ''}`;

export const ICON: Record<string, Ic> = {
  num: PhoneIncoming, plan: Clock, grp: Users, files: ListOrdered, svi: Grid3x3, user: User, vm: Voicemail, snd: Megaphone,
  ext: ExternalLink, hang: PhoneOff, dir: BookUser, raw: Settings2,
};
const FAMOF: Record<string, Fam> = { num: 'in', plan: 'cond', grp: 'dist', files: 'dist', svi: 'dist', user: 'user', vm: 'end', snd: 'end', ext: 'out', dir: 'out', raw: 'out', hang: 'stop' };

export function keyOf(d: Dest): string | null {
  if (!d) return null;
  if (d.t === 'plan' || d.t === 'hang' || d.t === 'dir') return d.t;
  if (d.t === 'ext') return `ext:${d.num ?? ''}`;
  if (d.t === 'raw') return `raw:${d.label ?? ''}`;
  return `${d.t}:${d.id}`;
}
export function destOf(k: string): Dest {
  if (k === 'plan' || k === 'hang' || k === 'dir') return { t: k };
  const i = k.indexOf(':'); const t = k.slice(0, i); const v = k.slice(i + 1);
  if (t === 'ext') return { t, num: v };
  if (t === 'raw' || t === 'n') return null;
  return { t, id: v };
}
// Type d'une sortie pour les listes d'autorisations du moteur (ALLOW).
const ctxOf = (node: string) => (node.startsWith('n:') ? 'nums' : node === 'plan' ? 'plan' : node.startsWith('svi:') ? 'svi' : node.startsWith('user:') ? 'fwd' : 'over');

export function buildPlan(g: any, sx: any) {
  const SV = g.SV;
  const nodes: SNode[] = [];
  const seen = new Set<string>();
  const queue: Dest[] = [];
  const reach = new Set<string>();
  const out = (k: string, l: string, d: Dest, need = true, soft = false): SOut => {
    const to = keyOf(d);
    if (d && to && !seen.has(to)) queue.push(d);
    return { k, l, to, need, soft };
  };
  const chg = (k: string) => !!g.CHG[k];
  // Numéros entrants
  for (const n of SV.nums) {
    nodes.push({ id: `n:${n.id}`, fam: 'in', icon: ICON.num, title: n.num, type: n.type, sum: !n.d ? 'Ne mène nulle part' : n.d.t === 'plan' ? 'Suit les horaires' : 'Direct, sans horaires',
      outs: [out('d', 'Arrive sur', n.d)], chg: chg(`nums:${n.id}`), warn: n.d ? undefined : 'Ce numéro n’arrive nulle part' });
  }
  const add = (d: Dest) => {
    const k = keyOf(d); if (!d || !k || seen.has(k)) return; seen.add(k);
    const x = d.t === 'user' ? g.uBy(d.id) : d.id ? g.byId(d.t, d.id) : null;
    const base = { id: k, fam: FAMOF[d.t] ?? 'out', icon: ICON[d.t] ?? Settings2 };
    switch (d.t) {
      case 'plan': {
        const h = g.HPLAN; const cl = !!g.CL;
        nodes.push({ ...base, title: h.name, type: 'Horaires', sum: cl ? `Fermeture exceptionnelle · ${sx.hz.planSum}` : sx.hz.planSum, tag: g.OPEN && !cl ? 'Ouvert' : 'Fermé', tagCls: cl ? 'bad' : g.OPEN ? 'ok' : 'idle', dot: 'live',
          outs: [out('open', 'Ouvert', SV.plan.open), out('closed', 'Fermé', SV.plan.closed)], chg: chg('plan:open') || chg('plan:closed') || chg('plan:hor') || chg(`hor:${h.id}`) });
        break;
      }
      case 'grp':
        if (!x) return void nodes.push({ ...base, title: 'Groupe supprimé', type: 'Groupe', sum: '', outs: [], warn: 'Ce groupe n’existe plus' });
        nodes.push({ ...base, title: x.name, type: `Groupe · ${x.ext}`, sum: `${plural(x.members.length, 'membre')} · ${String(g.STRAT[x.strat] ?? '').toLowerCase()} · ${x.ring} s`,
          outs: [out('over', 'Si personne ne répond', x.over)], chg: chg(k), warn: x.members.length ? undefined : 'Aucun membre : personne ne sonnera' });
        break;
      case 'files':
        if (!x) return void nodes.push({ ...base, title: 'File supprimée', type: 'File', sum: '', outs: [] });
        nodes.push({ ...base, title: x.name, type: `File d’attente · ${x.ext}`, sum: `${plural(x.agents.length, 'agent')} · attente ${x.max} min · ${String(g.mohL(x.moh)).toLowerCase()}`,
          outs: [out('over', 'Si personne ne prend', x.over)], chg: chg(k), warn: x.agents.length ? undefined : 'Aucun agent' });
        break;
      case 'svi': {
        if (!x) return void nodes.push({ ...base, title: 'SVI supprimé', type: 'SVI', sum: '', outs: [] });
        const gr = x.greet ? g.byId('snd', x.greet) : null;
        nodes.push({ ...base, title: x.name, type: `SVI${x.ext ? ` · ${x.ext}` : ''}`, sum: `${gr ? `Annonce « ${gr.name} »` : 'Sans annonce d’accueil'} · ${plural(x.keys.length, 'touche')}`,
          outs: [...x.keys.map((kk: any) => out(`k:${kk.k}`, `Touche ${kk.k}`, kk.d)), out('timeout', 'Rien n’est tapé', x.timeout, false), out('invalid', 'Erreur de saisie', x.invalid, false)],
          chg: chg(k), warn: x.keys.some((kk: any) => !kk.d) ? 'Une touche ne mène nulle part' : undefined });
        break;
      }
      case 'user': {
        if (!x) return void nodes.push({ ...base, title: 'Utilisateur retiré', type: 'Utilisateur', sum: '', outs: [] });
        const fw = (SV.uo[d.id!] || {}).fwd || null; const pv = g.byId('vm', `vu${d.id}`);
        nodes.push({ ...base, who: x.who, title: x.who, type: `Utilisateur · ${x.ext}`, sum: `Poste ${x.ext}${x.model ? ` · ${x.model}` : ''}`,
          outs: [out('fwd', 'Pas de réponse en 20 s', fw || (pv ? { t: 'vm', id: pv.id } : null), false, !fw && !!pv)], chg: chg(k) });
        break;
      }
      case 'vm':
        nodes.push({ ...base, title: x ? x.name : 'Boîte supprimée', type: x ? `Boîte vocale · ${x.ext}` : 'Boîte vocale', sum: x ? g.subOf(d) : '', outs: [], chg: chg(k) });
        break;
      case 'snd':
        nodes.push({ ...base, title: x ? x.name : 'Annonce supprimée', type: 'Annonce', sum: 'Joue l’annonce puis raccroche', outs: [] });
        break;
      case 'ext':
        nodes.push({ ...base, title: d.num || 'Numéro à saisir', type: 'Numéro externe', sum: 'Transfert hors du client', outs: [], warn: d.num ? undefined : 'Numéro à saisir' });
        break;
      case 'hang': nodes.push({ ...base, title: 'Raccrocher', type: 'Fin de l’appel', sum: 'L’appel se termine', outs: [] }); break;
      case 'dir': nodes.push({ ...base, title: 'Annuaire vocal', type: 'Annuaire', sum: 'L’appelant dit un nom', outs: [] }); break;
      default: nodes.push({ ...base, title: d.label || 'Destination Wazo', type: 'Réglage Wazo', sum: 'Réglé directement dans Wazo', outs: [] });
    }
  };
  // Parcours depuis les numéros, puis les services qui ne sont reliés à rien.
  for (let i = 0; i < queue.length; i++) { const k = keyOf(queue[i]); if (k) reach.add(k); add(queue[i]); }
  for (const t of ['grp', 'files', 'svi'] as const) for (const x of SV[t]) {
    const k = `${t}:${x.id}`;
    if (!seen.has(k)) { add({ t, id: x.id }); for (let i = 0; i < queue.length; i++) add(queue[i]); }
  }
  for (const n of nodes) if (!reach.has(n.id) && !n.id.startsWith('n:') && !n.warn) n.warn = 'Aucun numéro n’y mène';
  return nodes;
}

// Écrit une sortie dans le brouillon (avec un libellé pour « Annuler » et la liste des changements).
export function setOut(g: any, node: string, o: string, d: Dest) {
  const L = d ? g.dl(d) : 'non attribué';
  if (node.startsWith('n:')) { const id = node.slice(2); const n = g.SV.nums.find((x: any) => x.id === id); return g.setDest(['nums', id], d, `Numéro ${n?.num ?? ''} : ${L}`, `n:${id}`); }
  if (node === 'plan') return g.setDest(['plan', o], d, `Plan d’appel, quand c’est ${o === 'open' ? 'ouvert' : 'fermé'} : ${L}`, `p:${o}`);
  const i = node.indexOf(':'); const t = node.slice(0, i); const id = node.slice(i + 1);
  if (t === 'user') return g.setFwd(id, d);
  const x = g.byId(t, id); if (!x) return;
  const what = o === 'over' ? (t === 'grp' ? 'si personne ne répond' : 'si personne ne prend') : o === 'timeout' ? 'rien tapé' : o === 'invalid' ? 'erreurs' : `touche ${o.slice(2)}`;
  return g.setDest([t, id, o], d, `${t === 'grp' ? 'Groupe' : t === 'files' ? 'File' : 'SVI'} ${x.name}, ${what} : ${L}`, `o:${id}`);
}
export function curOut(g: any, node: string, o: string): Dest {
  const SV = g.SV;
  if (node.startsWith('n:')) return SV.nums.find((x: any) => x.id === node.slice(2))?.d ?? null;
  if (node === 'plan') return SV.plan[o] ?? null;
  const i = node.indexOf(':'); const t = node.slice(0, i); const id = node.slice(i + 1);
  if (t === 'user') return (SV.uo[id] || {}).fwd ?? null;
  const x = g.byId(t, id); if (!x) return null;
  if (o.startsWith('k:')) return x.keys.find((k: any) => k.k === o.slice(2))?.d ?? null;
  return x[o] ?? null;
}
export function accepts(g: any, node: string, d: Drag | Dest) {
  if (!d) return false;
  const allow: string[] = g.ALLOW[ctxOf(node)] ?? [];
  if (!allow.includes(d.t)) return false;
  if ('id' in d && d.id && node === `${d.t}:${d.id}`) return false;
  if (d.t === 'snd' && 'id' in d && d.id && g.byId('snd', d.id)?.kind !== 'ann') return false;
  return true;
}
export const allowOf = (g: any, node: string) => g.ALLOW[ctxOf(node)] as string[];

// ===== Simulation d'un appel =====
export type Scenario = { num: string; day: number; time: string; answer: boolean; keys: string };
export type Step = { node: string; l: string; end?: boolean; bad?: boolean };
export function simulate(g: any, nodes: SNode[], sc: Scenario): { steps: Step[]; path: NonNullable<Path> } {
  const by = new Map(nodes.map((n) => [n.id, n]));
  const steps: Step[] = []; const path = { nodes: new Set<string>(), edges: new Set<string>(), order: [] as string[] };
  const keys = sc.keys.replace(/[^0-9*#]/g, '').split(''); let ki = 0;
  const [hh, mm] = (sc.time || '10:00').split(':').map(Number); const hour = (hh || 0) + (mm || 0) / 60;
  const h = g.HPLAN; const ferie = sc.day === 7;
  let cur = `n:${sc.num}`; const pass = new Map<string, number>();
  const go = (o: string) => { const n = by.get(cur); const to = n?.outs.find((x) => x.k === o)?.to ?? null; if (to) { const e = `${cur}::${o}`; path.edges.add(e); path.order.push(e); } return to; };
  for (let i = 0; i < 40 && cur; i++) {
    const n = by.get(cur); if (!n) break;
    path.nodes.add(cur);
    const c = (pass.get(cur) ?? 0) + 1; pass.set(cur, c);
    if (c > 2) { steps.push({ node: cur, l: 'L’appel tourne en boucle : il faut une issue', end: true, bad: true }); break; }
    const t = cur === 'plan' ? 'plan' : cur.slice(0, cur.indexOf(':'));
    let next: string | null = null;
    if (t === 'n') { steps.push({ node: cur, l: `Appel sur le ${n.title}` }); next = go('d'); if (!next) { steps.push({ node: cur, l: 'Le numéro ne mène nulle part', end: true, bad: true }); break; } }
    else if (t === 'plan') {
      const open = ferie ? (h.hol.length ? false : h.days[0].some((b: number[]) => hour >= b[0] && hour < b[1])) : g.isOpenAt(h, sc.day, hour, '--');
      steps.push({ node: cur, l: `Horaires « ${n.title} » : ${open ? 'ouvert' : 'fermé'}${ferie ? ' (jour férié)' : ''}` });
      next = go(open ? 'open' : 'closed');
    } else if (t === 'grp' || t === 'files' || t === 'user') {
      const who = n.title;
      if (sc.answer) { steps.push({ node: cur, l: `${t === 'grp' ? 'Le groupe' : t === 'files' ? 'La file' : ''} ${who} décroche`.trim(), end: true }); break; }
      steps.push({ node: cur, l: t === 'files' ? `File ${who} : personne ne prend l’appel` : t === 'grp' ? `Groupe ${who} : personne ne répond` : `${who} ne répond pas` });
      next = go(t === 'user' ? 'fwd' : 'over');
    } else if (t === 'svi') {
      const k = keys[ki++];
      const o = !k ? 'timeout' : n.outs.some((x) => x.k === `k:${k}`) ? `k:${k}` : 'invalid';
      steps.push({ node: cur, l: `SVI ${n.title} : ${!k ? 'rien n’est tapé' : o === 'invalid' ? `touche ${k} invalide` : `touche ${k}`}` });
      next = go(o);
    } else { steps.push({ node: cur, l: t === 'vm' ? `Message dans « ${n.title} »` : t === 'snd' ? `Annonce « ${n.title} », puis fin` : t === 'ext' ? `Transfert vers le ${n.title}` : t === 'hang' ? 'L’appel se termine' : n.title, end: true }); break; }
    if (!next) { steps.push({ node: cur, l: 'Aucune suite : l’appel se termine', end: true, bad: true }); break; }
    cur = next;
  }
  return { steps, path };
}
