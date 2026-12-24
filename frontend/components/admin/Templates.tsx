'use client';
// Admin > Modèles : ce qu'un modèle d'installation pose chez un client. Tout y est modifiable.
import { useState } from 'react';
import { Copy, Layers, Plus, RotateCcw, Trash2 } from '@/components/icons';
import { LHead, LP, LRow } from '@/components/lp/ListPanel';
import { Lbl, Sw } from '@/components/ops/rk-ui';
import '@/components/ops/raccordement.css';
import { summary, type TDest, type Template } from '@/components/templates/templates';
import '@/components/templates/templates.css';
import { Choices, NumField } from './fields';
import { DAYS, hh, type P, resetOf, TIMES, valueOf } from './sections';

type Kind = 'roles' | 'grp' | 'files' | 'svi' | 'vm';
type Opts = [string, string][];
const uid = () => Math.random().toString(36).slice(2, 10);
const KEYS = [...'1234567890*#'];

function DestSel({ T, v, set, label, self }: { T: Template; v: TDest; set: (d: TDest) => void; label: string; self?: string }) {
  const groups: [string, Exclude<TDest, null>['t'], { id: string; name: string }[]][] = [['Groupes', 'grp', T.grp], ['Files', 'files', T.files], ['Menus', 'svi', T.svi], ['Messageries', 'vm', T.vm], ['Première personne du rôle', 'role', T.roles]];
  const pick = (x: string) => { const [t, id] = x.split(':'); set(!t ? null : t === 'hang' ? { t } : t === 'ext' ? { t, num: '' } : ({ t, id } as TDest)); };
  return <span className="tpd"><select className="in" value={!v ? '' : v.id ? `${v.t}:${v.id}` : v.t} onChange={(e) => pick(e.target.value)} aria-label={label}>
    <option value="">À choisir chez le client</option>
    {groups.map(([l, t, xs]) => { const o = xs.filter((x) => `${t}:${x.id}` !== self); return o.length ? <optgroup key={t} label={l}>{o.map((x) => <option key={x.id} value={`${t}:${x.id}`}>{x.name || 'Sans nom'}</option>)}</optgroup> : null; })}
    <option value="ext">Numéro externe</option><option value="hang">Raccrocher</option></select>
    {v?.t === 'ext' && <input className="in num" inputMode="tel" value={v.num ?? ''} maxLength={20} placeholder="02 41 00 00 00" onChange={(e) => set({ t: 'ext', num: e.target.value })} aria-label={`${label}, numéro externe`} />}</span>;
}

export function Templates({ groupStrats, queueStrats, ...p }: P & { groupStrats: Opts; queueStrats: Opts }) {
  const list = valueOf(p.s, p.draft) as Template[]; const [cur, setCur] = useState(list[0]?.id);
  const T = list.find((x) => x.id === cur) ?? list[0];
  const save = (l: Template[]) => p.set(p.s.k, l);
  const up = (v: Partial<Template>) => save(list.map((x) => (x.id === T.id ? { ...x, ...v } : x)));
  const free = (l: string) => { let s = l.slice(0, 36), n = 2; while (list.some((x) => x.l.toLowerCase() === s.toLowerCase())) s = `${l.slice(0, 36)} ${n++}`; return s; };
  const add = (from?: Template) => { const id = `m-${uid()}`; save([...list, from ? { ...from, id, l: free(from.l) } : { id, l: free('Nouveau modèle'), roles: [{ id: 'equipe', name: 'Équipe', n: 1 }], grp: [], files: [], svi: [], vm: [], hor: { name: 'Bureaux', days: [0, 1, 2, 3, 4, 5, 6].map((d) => (d < 5 ? [[9, 12.5], [14, 17.5]] : [])), hol: true }, plan: { open: null, closed: null } }]); setCur(id); };
  const bar = <><button className="btn" onClick={() => add()} disabled={list.length >= 40}><Plus size={15} />Ajouter un modèle</button>{resetOf(p) && <button className="btn ghost" onClick={resetOf(p)}><RotateCcw size={15} />Valeurs d’origine</button>}</>;
  if (!T) return <LP narrow tool={bar} list={<p className="mute lnone">Aucun modèle.</p>} panel={null} />;

  const put = <K extends Kind>(k: K, id: string, v: Partial<Template[K][number]>) => up({ [k]: (T[k] as any[]).map((x) => (x.id === id ? { ...x, ...v } : x)) } as Partial<Template>);
  const plus = (k: Kind, v: object) => up({ [k]: [...T[k], { id: `x-${uid()}`, ...v }] } as Partial<Template>);
  // Retirer un élément vide aussi ce qui y menait.
  const drop = (k: Kind, id: string) => {
    const walk = (x: any): any => (Array.isArray(x) ? x.map(walk) : x && typeof x === 'object' ? (x.t === (k === 'roles' ? 'role' : k) && x.id === id ? null : Object.fromEntries(Object.entries(x).map(([a, b]) => [a, a === 'roles' && k === 'roles' && Array.isArray(b) && typeof b[0] === 'string' ? b.filter((r) => r !== id) : walk(b)]))) : x);
    up(walk({ ...T, [k]: (T[k] as any[]).filter((x) => x.id !== id) }));
  };
  const name = (k: Kind, x: { id: string; name: string }, l = 'Nom') => <Lbl l={l}><input className="in" value={x.name} maxLength={60} onChange={(e) => put(k, x.id, { name: e.target.value })} aria-label={l} /></Lbl>;
  const who = (k: 'grp' | 'files' | 'vm', x: { id: string; roles: string[] }, l: string) => <div className="rk-lbl w"><span>{l}</span>{T.roles.length ? <Choices all={T.roles.map((r) => [r.id, r.name || 'Sans nom'])} v={x.roles} set={(roles) => put(k, x.id, { roles })} label={l} /> : <small>Ajoute d’abord un rôle.</small>}</div>;
  const del = (k: Kind, x: { id: string; name: string }) => <button type="button" className="ico" onClick={() => drop(k, x.id)} aria-label={`Supprimer ${x.name}`} title="Supprimer"><Trash2 size={15} /></button>;
  const num = (v: string) => (v === '' ? '' : Number(v)) as number;
  const sec = (l: string, k: Kind, btn: string, v: () => object, body: React.ReactNode) => <section aria-label={l}><h3 aria-level={2}>{l}<button type="button" className="btn sm2" disabled={T[k].length >= 20} onClick={() => plus(k, v())}><Plus size={14} />{btn}</button></h3>{body}</section>;
  const dest = (l: string, v: TDest, set: (d: TDest) => void, self?: string) => <div className="rk-lbl"><span>{l}</span><DestSel T={T} v={v} set={set} label={l} self={self} /></div>;
  const days = (d: [number, number][][]) => up({ hor: { ...T.hor, days: d } });
  const setDay = (i: number, b: [number, number][]) => days(T.hor.days.map((x, j) => (j === i ? b : x)));

  return (
    <LP narrow panelKey={T.id} tool={bar}
      list={list.map((x, i) => <LRow key={x.id} i={i} on={x.id === T.id} onClick={() => setCur(x.id)} icon={<Layers size={16} />} title={x.l || 'Sans nom'} sub={<span className="tps">{summary(x)}</span>} />)}
      panel={<><LHead big={<span className="lic big"><Layers size={20} /></span>} kind="Modèle" title={T.l || 'Sans nom'}
        state={<><button className="btn sm2" onClick={() => add(T)} disabled={list.length >= 40}><Copy size={14} />Dupliquer</button><button className="btn sm2" onClick={() => save(list.filter((x) => x.id !== T.id))}><Trash2 size={14} />Supprimer</button></>} />
        <div className="tpe">
          <section aria-label="Général"><Lbl l="Nom du modèle"><input className="in" value={T.l} maxLength={40} onChange={(e) => up({ l: e.target.value })} aria-label="Nom du modèle" /></Lbl></section>
          {sec('Rôles', 'roles', 'Rôle', () => ({ name: 'Nouveau rôle', n: 1 }), T.roles.map((r) => <div key={r.id} className="tpg">
            <input className="in" value={r.name} maxLength={60} onChange={(e) => put('roles', r.id, { name: e.target.value })} aria-label="Nom du rôle" /><RoleN v={r.n} set={(v) => put('roles', r.id, { n: num(v) })} l={r.name} />{del('roles', r)}</div>))}
          <section aria-label="Chemin des appels"><h3 aria-level={2}>Chemin des appels</h3><div className="tpb" style={{ paddingRight: 14 }}>
            {dest('Quand c’est ouvert', T.plan.open, (open) => up({ plan: { ...T.plan, open } }))}{dest('Quand c’est fermé', T.plan.closed, (closed) => up({ plan: { ...T.plan, closed } }))}</div></section>
          <section aria-label="Horaires"><h3 aria-level={2}>Horaires</h3><Lbl l="Nom"><input className="in" value={T.hor.name} maxLength={60} onChange={(e) => up({ hor: { ...T.hor, name: e.target.value } })} aria-label="Nom des horaires" /></Lbl>
            {DAYS.map((l, i) => { const b = T.hor.days[i], end = b.length ? b[b.length - 1][1] : 0;
              const sel = (j: number, k: 0 | 1) => { const min = k ? b[j][0] : j ? b[j - 1][1] : -1, max = k ? b[j + 1]?.[0] ?? 24.25 : b[j][1];
                return <select className="in num" value={b[j][k]} onChange={(e) => setDay(i, b.map((x, n) => (n === j ? (k ? [x[0], Number(e.target.value)] : [Number(e.target.value), x[1]]) : x)))} aria-label={`${l}, tranche ${j + 1}, ${k ? 'fin' : 'début'}`}>{TIMES.filter((t) => t > min && t < max).map((t) => <option key={t} value={t}>{hh(t)}</option>)}</select>; };
              return <div key={l} className="tpj"><b>{l}</b><span>{b.length ? b.map((_, j) => <span key={j} className="adn">{sel(j, 0)}<small>à</small>{sel(j, 1)}<button type="button" className="ico" onClick={() => setDay(i, b.filter((_x, n) => n !== j))} aria-label={`${l} : retirer la tranche ${j + 1}`}><Trash2 size={15} /></button></span>) : 'Fermé'}</span>
                <span><button type="button" className="ico" disabled={b.length >= 4 || end > 23} onClick={() => setDay(i, [...b, b.length ? [end + 0.5, Math.min(end + 2.5, 24)] : [9, 12.5]])} aria-label={`${l} : ajouter une tranche`} title="Ajouter une tranche"><Plus size={15} /></button>
                  <button type="button" className="ico" disabled={!b.length} onClick={() => days(T.hor.days.map((x) => (x.length ? b.map((y) => [...y] as [number, number]) : x)))} aria-label={`${l} : copier sur les autres jours ouverts`} title="Copier sur les autres jours ouverts"><Copy size={15} /></button></span></div>; })}
            <div className="tpw"><span>Fermé les jours fériés</span><Sw on={T.hor.hol} set={(hol) => up({ hor: { ...T.hor, hol } })} label="Fermé les jours fériés" /></div></section>
          {sec('Menus', 'svi', 'Menu', () => ({ name: 'Nouveau menu', say: '', keys: [{ k: '1', d: null }], timeout: null, invalid: null }), T.svi.map((s) => <div key={s.id} className="tpb">{name('svi', s)}{del('svi', s)}
            <div className="w"><Lbl l="Texte de l’annonce" q="Proposé au technicien, qui enregistre l’annonce. {client} est remplacé par le nom du client."><textarea className="in" rows={3} maxLength={500} value={s.say} onChange={(e) => put('svi', s.id, { say: e.target.value.replace(/\n/g, ' ') })} aria-label="Texte de l’annonce" /></Lbl></div>
            <div className="rk-lbl w"><span>Touches</span><div className="tpq">{s.keys.map((k, i) => <div key={k.k}>
              <select className="in num" value={k.k} onChange={(e) => put('svi', s.id, { keys: s.keys.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)) })} aria-label={`Touche ${i + 1}`}>{KEYS.filter((x) => x === k.k || !s.keys.some((y) => y.k === x)).map((x) => <option key={x}>{x}</option>)}</select>
              <DestSel T={T} v={k.d} set={(d) => put('svi', s.id, { keys: s.keys.map((x, j) => (j === i ? { ...x, d } : x)) })} label={`Touche ${k.k} : destination`} />
              <button type="button" className="ico" onClick={() => put('svi', s.id, { keys: s.keys.filter((_, j) => j !== i) })} aria-label={`Retirer la touche ${k.k}`}><Trash2 size={15} /></button></div>)}</div>
              {s.keys.length < 12 && <span><button type="button" className="btn sm2" onClick={() => put('svi', s.id, { keys: [...s.keys, { k: KEYS.find((x) => !s.keys.some((y) => y.k === x))!, d: null }] })}><Plus size={14} />Touche</button></span>}</div>
            {dest('Sans choix', s.timeout, (timeout) => put('svi', s.id, { timeout }))}{dest('Mauvaise touche', s.invalid, (invalid) => put('svi', s.id, { invalid }))}</div>))}
          {sec('Groupes', 'grp', 'Groupe', () => ({ name: 'Nouveau groupe', strat: groupStrats[0]?.[0] ?? 'all', ring: 25, roles: [], over: null }), T.grp.map((g) => <div key={g.id} className="tpb">{name('grp', g)}{del('grp', g)}
            <Lbl l="Sonnerie"><select className="in" value={g.strat} onChange={(e) => put('grp', g.id, { strat: e.target.value })} aria-label="Sonnerie">{groupStrats.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Lbl>
            <Lbl l="Durée"><NumField v={g.ring} set={(v) => put('grp', g.id, { ring: num(v) })} min={5} max={120} unit="s" label="Durée de sonnerie" /></Lbl>
            {who('grp', g, 'Rôles qui sonnent')}{dest('Sans réponse', g.over, (over) => put('grp', g.id, { over }), `grp:${g.id}`)}</div>))}
          {sec('Files d’attente', 'files', 'File', () => ({ name: 'Nouvelle file', strat: queueStrats[0]?.[0] ?? 'long', max: 5, pos: true, roles: [], over: null }), T.files.map((q) => <div key={q.id} className="tpb">{name('files', q)}{del('files', q)}
            <Lbl l="Répartition"><select className="in" value={q.strat} onChange={(e) => put('files', q.id, { strat: e.target.value })} aria-label="Répartition">{queueStrats.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Lbl>
            <Lbl l="Attente maximale"><NumField v={q.max} set={(v) => put('files', q.id, { max: num(v) })} min={1} max={120} unit="min" label="Attente maximale" /></Lbl>
            <Lbl l="Annoncer la position"><Sw on={q.pos} set={(pos) => put('files', q.id, { pos })} label="Annoncer la position" /></Lbl>
            {who('files', q, 'Rôles qui répondent')}{dest('Sans réponse', q.over, (over) => put('files', q.id, { over }), `files:${q.id}`)}</div>))}
          {sec('Messageries partagées', 'vm', 'Messagerie', () => ({ name: 'Nouvelle messagerie', roles: [] }), T.vm.map((m) => <div key={m.id} className="tpb">{name('vm', m)}{del('vm', m)}{who('vm', m, 'Rôles qui consultent')}</div>))}
        </div></>} />);
}
const RoleN = ({ v, set, l }: { v: number; set: (v: string) => void; l: string }) => <span className="adn" style={{ width: 116 }}><input className="in num" inputMode="numeric" value={v} style={{ width: 58 }} onChange={(e) => set(e.target.value.replace(/\D/g, '').slice(0, 2))} aria-label={`${l} : nombre de personnes`} /><small>pers.</small></span>;
