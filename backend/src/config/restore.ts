import type { Config, Dest, Hor, Vm } from './config.types';
import { same, settlePeriods } from './periods';
import { normCidValue, normEmail, normMobile } from './user-fields';
import { remapIds } from './wazo-config';

// Retour à une version : transforme la configuration gardée (S) en un brouillon
// publiable aujourd'hui, à partir de ce que Wazo contient maintenant (P).
// - Ce qui existe encore est modifié sur place, ce qui a disparu est recréé.
// - Ce que Wazo ne saurait pas refaire est gardé : utilisateurs et numéros
//   ajoutés depuis, boîtes vocales (leurs messages seraient perdus).
// - notes : ce qui ne peut pas revenir tout seul, à reprendre à la main.

const J = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const digits = (s: string) => (s || '').replace(/\D/g, '');
const norm = (s: string) => (s || '').trim().toLowerCase();
const tempId = (t: string) => `new-${t}-${Math.random().toString(36).slice(2, 10)}`;
const personal = (v: Vm) => v.kind === 'perso' && !!v.owners?.[0];

export function restoreDraft(version: Config, P: Config): { draft: Config; notes: string[] } {
  const notes: string[] = [];
  const note = (l: string) => { if (!notes.includes(l)) notes.push(l); };
  let S = J({ ...version, grp: version.grp ?? [], files: version.files ?? [], svi: version.svi ?? [], vm: version.vm ?? [], nums: version.nums ?? [], hor: version.hor ?? [],
    users: version.users ?? [], uo: version.uo ?? {}, xu: version.xu ?? [], hid: version.hid ?? [], plan: version.plan ?? { open: null, closed: null, hor: '' } });
  // Identifiants de la version -> identifiants d'aujourd'hui (ou provisoires, pour recréer).
  const ids = new Map<string, string>();

  // ---------- utilisateurs ----------
  // La version garde la base d'avant sa publication : nom et numéro changés ce jour-là sont dans uo.
  const then = [...S.users, ...S.xu.filter((x) => !S.users.some((u) => u.key === x.key))].filter((u) => !S.hid.includes(u.key))
    .map((u) => ({ key: u.key, who: S.uo[u.key]?.who || u.who, ext: S.uo[u.key]?.ext || u.ext }));
  const now = new Map(P.users.map((u) => [u.key, u]));
  const added = P.users.filter((u) => !then.some((x) => x.key === u.key));
  const xu: Config['xu'] = [];
  for (const u of then.filter((x) => !now.has(x.key))) {
    const holder = u.ext ? added.find((x) => x.ext === u.ext) : undefined;
    if (holder) {
      ids.set(u.key, holder.key);
      if (norm(holder.who) !== norm(u.who)) note(`${u.who} n’existe plus : ${holder.who}, qui a repris le ${u.ext}, prend sa place`);
    } else {
      const key = tempId('u'); ids.set(u.key, key); xu.push({ key, who: u.who, ext: u.ext });
      note(`${u.who} est recréé : téléphone à attribuer de nouveau`);
    }
  }
  const replaced = new Set(ids.values());
  const busy = new Set(added.map((u) => u.ext).filter(Boolean));

  // ---------- éléments : même identifiant, sinon même numéro, sinon même nom ----------
  const pair = (t: 'grp' | 'files' | 'svi' | 'hor', short: string) => {
    const free = (P[t] as any[]).filter((p) => !(S[t] as any[]).some((s) => s.id === p.id));
    for (const s of S[t] as any[]) {
      if ((P[t] as any[]).some((p) => p.id === s.id)) continue;
      const i = [free.findIndex((p) => !!s.ext && p.ext === s.ext), free.findIndex((p) => norm(p.name) === norm(s.name))].find((x) => x >= 0);
      ids.set(s.id, i === undefined ? tempId(short) : free.splice(i, 1)[0].id);
    }
  };
  pair('grp', 'g'); pair('files', 'q'); pair('svi', 'i'); pair('hor', 'h');
  // Boîtes : une boîte personnelle suit son utilisateur, une boîte partagée son numéro.
  const fresh = new Set<string>(); // boîtes nées dans un brouillon : leurs réglages n'y sont pas complets
  const drop = new Set<string>();
  for (const v of S.vm) {
    if (v.id.startsWith('vu')) fresh.add(v.id);
    if (P.vm.some((p) => p.id === v.id)) continue;
    if (personal(v)) {
      const own = ids.get(v.owners[0]) ?? v.owners[0];
      if (!now.has(own) && !xu.some((x) => x.key === own)) { drop.add(v.id); continue; }
      const p = P.vm.find((x) => personal(x) && x.owners[0] === own);
      ids.set(v.id, p?.id ?? `vu${own}`);
      if (!p && now.has(own)) note(`Messagerie de ${v.name} recréée vide`);
    } else {
      const p = P.vm.find((x) => !personal(x) && !S.vm.some((s) => s.id === x.id) && ((!!v.ext && x.ext === v.ext) || norm(x.name) === norm(v.name)) && ![...ids.values()].includes(x.id));
      ids.set(v.id, p?.id ?? tempId('v'));
      if (!p) note(`Boîte vocale ${v.name} recréée vide`);
    }
  }
  const wasFresh = new Set([...fresh].map((x) => ids.get(x) ?? x));
  S.vm = S.vm.filter((v) => !drop.has(v.id));
  S = remapIds(S, ids);

  // ---------- brouillon ----------
  const D: Config = { ...J(P), xu, hid: [], uo: {} };
  const known = new Set([...now.keys(), ...xu.map((x) => x.key)]);
  const people = (l: string[]) => [...new Set(l ?? [])].filter((k) => known.has(k));
  // Champ équivalent à celui d'aujourd'hui : on garde la forme d'aujourd'hui, sinon il paraîtrait modifié.
  const over = <T extends { id: string }>(p: T | undefined, s: T): T => (p ? { ...J(p), ...Object.fromEntries(Object.entries(s).filter(([k, v]) => v !== undefined && !same(v, (p as any)[k]))) } as T : s);
  const extOf = (p: { ext: string } | undefined, s: { name: string; ext: string }) => {
    if (!s.ext || !busy.has(s.ext) || p?.ext === s.ext) return s.ext;
    note(`${s.name} : le ${s.ext} est pris par un utilisateur ajouté depuis`);
    return p?.ext ?? '';
  };
  const at = <T extends { id: string }>(l: T[], id: string) => l.find((x) => x.id === id);

  D.grp = S.grp.map((s) => { const p = at(P.grp, s.id); return over(p, { ...s, ext: extOf(p, s), members: people(s.members) }); });
  D.files = S.files.map((s) => { const p = at(P.files, s.id); return over(p, { ...s, ext: extOf(p, s), agents: people(s.agents) }); });
  // Le numéro d'un SVI n'existe pas dans Wazo.
  D.svi = S.svi.map((s) => { const p = at(P.svi, s.id); return over(p, { ...s, ext: p ? p.ext : s.ext }); });
  D.vm = [
    ...S.vm.map((s) => {
      const p = at(P.vm, s.id);
      const o = { ...s, owners: people(s.owners) };
      return p && wasFresh.has(s.id) ? J(p) : over(p, p && personal(p) ? { ...o, kind: p.kind, owners: p.owners } : o);
    }),
    ...P.vm.filter((p) => !at(S.vm, p.id)).map(J),
  ];
  for (const p of P.vm) if (!personal(p) && !at(S.vm, p.id)) note(`Boîte vocale ${p.name}, créée depuis : gardée`);

  D.hor = S.hor.map((s) => {
    const p = at(P.hor, s.id);
    const lost = (s.wz ?? []).filter((w) => !(p?.wz ?? []).some((x) => x.k === w.k));
    if (lost.length) note(`Horaires ${s.name}, à remettre dans Wazo : ${lost.map((w) => w.l).join(', ')}`);
    const exc = (l: Hor['exc']) => (l ?? []).map(({ d, l: t, mode }) => ({ d, l: t, mode })).sort((a, b) => (a.d + a.mode < b.d + b.mode ? -1 : 1));
    const h: Hor = { id: s.id, name: s.name, days: s.days,
      hol: p && same([...p.hol].sort(), [...(s.hol ?? [])].sort()) ? p.hol : s.hol ?? [], exc: p && same(exc(p.exc), exc(s.exc)) ? p.exc : s.exc ?? [] };
    return settlePeriods(over(p, h), p);
  });

  // Numéros : reconnus par leur numéro (l'identifiant change quand on le retire puis le remet).
  const numNow = (n: { id: string; num: string }) => P.nums.find((p) => digits(p.num) === digits(n.num));
  D.nums = S.nums.map((s) => { const p = numNow(s); return p ? { ...J(p), d: same(p.d, s.d) ? p.d : s.d } : { ...s, id: tempId('n') }; });
  for (const p of P.nums) if (!S.nums.some((s) => digits(s.num) === digits(p.num))) { D.nums.push(J(p)); note(`Numéro ${p.num}, ajouté depuis : gardé`); }
  // Sans numéro à l'époque, le plan était vide : le reprendre couperait les numéros d'aujourd'hui.
  if (S.nums.length) D.plan = { open: same(P.plan.open, S.plan.open) ? P.plan.open : S.plan.open, closed: same(P.plan.closed, S.plan.closed) ? P.plan.closed : S.plan.closed, hor: S.plan.hor };
  if (!at(D.hor, D.plan.hor)) { const p = at(P.hor, P.plan.hor); if (p) { D.plan.hor = p.id; D.hor.push(J(p)); } else D.plan.hor = D.hor[0]?.id ?? ''; }

  // Fiches : ce que la version ne dit pas reste comme aujourd'hui.
  const eq = (f: (v: string | undefined) => unknown, a?: string, b?: string) => f(a) === f(b);
  for (const u of P.users) {
    const p = P.uo[u.key] ?? {}, was = then.find((x) => x.key === u.key), s = S.uo[u.key] ?? {};
    if (!was) { if (P.uo[u.key]) D.uo[u.key] = J(p); if (!replaced.has(u.key)) note(`${u.who}, ajouté depuis : gardé`); continue; }
    const o: Config['uo'][string] = J(p);
    if (was.who && was.who !== u.who) o.who = was.who;
    if (was.ext && was.ext !== u.ext) { if (busy.has(was.ext)) note(`${was.who} garde le ${u.ext} : le ${was.ext} est pris par un utilisateur ajouté depuis`); else o.ext = was.ext; }
    if (s.cid !== undefined && !eq(normCidValue, s.cid, p.cid)) o.cid = s.cid;
    if (s.email !== undefined && !eq(normEmail, s.email, p.email)) o.email = s.email;
    if (s.mob !== undefined && !eq(normMobile, s.mob, p.mob)) o.mob = s.mob;
    // Renvoi vers sa propre messagerie : c'est le réglage de départ, il n'est pas noté.
    const own = D.vm.find((v) => personal(v) && v.owners[0] === u.key);
    const fwd = s.fwd && !(s.fwd.t === 'vm' && s.fwd.id === own?.id) ? s.fwd : null;
    if (!same(fwd, p.fwd ?? null)) { if (fwd) o.fwd = fwd; else delete o.fwd; }
    D.uo[u.key] = o;
  }
  for (const x of xu) { const { who: _w, ext: _e, ...s } = S.uo[x.key] ?? {}; if (Object.keys(s).length) D.uo[x.key] = s; }

  // ---------- ce qui est gardé garde aussi ce vers quoi il renvoie ----------
  const follow = (d: Dest | null | undefined) => {
    if (!d?.id || !['grp', 'files', 'svi'].includes(d.t)) return;
    const t = d.t as 'grp' | 'files' | 'svi', p = at(P[t] as any[], d.id) as any;
    if (!p || at(D[t] as any[], d.id)) return;
    (D[t] as any[]).push(J(p)); note(`${p.name}, créé depuis et encore utilisé : gardé`);
    [p.over, p.timeout, p.invalid, ...(p.keys ?? []).map((k: any) => k.d)].forEach(follow);
  };
  D.nums.forEach((n) => follow(n.d)); Object.values(D.uo).forEach((o) => follow(o.fwd)); follow(D.plan.open); follow(D.plan.closed);

  // ---------- destinations et sons qui n'existent plus ----------
  const live = J(P), raws = JSON.stringify(live).includes('"raw"') ? collectRaw(live) : [];
  const ok = (d: Dest) => {
    switch (d.t) {
      case 'user': return known.has(d.id ?? '');
      case 'snd': return P.snd.some((x) => x.id === d.id);
      case 'grp': case 'files': case 'svi': case 'vm': return !!at(D[d.t] as any[], d.id ?? '');
      default: return true;
    }
  };
  const fix = (d: Dest | null | undefined, where: string): Dest | null => {
    if (!d) return null;
    if (!ok(d)) { note(`${where} : la destination n’existe plus, à choisir`); return null; }
    if (d.t === 'raw' && !raws.some((r) => same(r, d.raw))) note(`${where} : ${d.label ?? 'destination réglée dans Wazo'}, à vérifier`);
    return d;
  };
  const sound = (id: string, where: string) => { if (!id || P.snd.some((x) => x.id === id)) return id || ''; if (/^[ms]:/.test(id)) note(`${where} : le son n’existe plus, à choisir`); return ''; };
  for (const g of D.grp) { g.over = fix(g.over, `Groupe ${g.name}`); g.moh = sound(g.moh, `Groupe ${g.name}`); if (g.vm && !at(D.vm, g.vm)) g.vm = ''; }
  for (const q of D.files) { q.over = fix(q.over, `File ${q.name}`); q.moh = sound(q.moh, `File ${q.name}`); }
  for (const i of D.svi) {
    i.greet = sound(i.greet, `SVI ${i.name}`); i.timeout = fix(i.timeout, `SVI ${i.name}`); i.invalid = fix(i.invalid, `SVI ${i.name}`);
    i.keys = i.keys.map((k) => ({ ...k, d: fix(k.d, `SVI ${i.name}, touche ${k.k}`) }));
  }
  for (const v of D.vm) v.greet = sound(v.greet, `Boîte ${v.name}`);
  for (const n of D.nums) n.d = fix(n.d, `Numéro ${n.num}`);
  D.plan.open = fix(D.plan.open, 'Plan d’appel, ouvert'); D.plan.closed = fix(D.plan.closed, 'Plan d’appel, fermé');
  for (const [k, o] of Object.entries(D.uo)) if (o.fwd) { const d = fix(o.fwd, `Renvoi de ${now.get(k)?.who ?? xu.find((x) => x.key === k)?.who ?? ''}`); if (d) o.fwd = d; else delete o.fwd; }
  return { draft: D, notes };
}

// Destinations propres à Wazo encore en place aujourd'hui.
function collectRaw(x: any, out: unknown[] = []): unknown[] {
  if (Array.isArray(x)) x.forEach((y) => collectRaw(y, out));
  else if (x && typeof x === 'object') { if (x.t === 'raw') out.push(x.raw); else Object.values(x).forEach((y) => collectRaw(y, out)); }
  return out;
}
