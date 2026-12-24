'use client';
// Plan d'appel en schéma, à la manière des schémas d'appel de Synapse : palette
// à gauche (glisser sur une sortie, ou cliquer pour relier la sortie choisie),
// canevas avec rangement automatique, inspecteur fixe à droite, vue liste et
// simulation d'un appel. Tout part dans le brouillon, publié par « Publier ».
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ReactFlowProvider } from '@xyflow/react';
import {
  AlertTriangle, CheckCircle2, ChevronRight, Clock, Crosshair, LayoutGrid, List, Lock, PhoneCall, Play, Plus, RefreshCw, Search, Workflow, X,
} from '@/components/icons';
import { hueOf, iniOf } from '@/components/services/engine';
import { Mode } from '@/components/Mode';
import { Chain } from '@/components/ops/Impacts';
import { addDays, moment, nowParis, timeOf } from '@/lib/appel';
import { zoomOf } from '@/lib/display';
import { Canvas } from './Canvas';
import { dragNow } from './Bloc';
import { DestPicker } from './DestPicker';
import { ICON, accepts, allowOf, buildPlan, curOut, destOf, keyOf, setOut, simulate, type Dest, type Scenario, type Sim } from './plan';
import { DND, FAM, type Drag, type Fam } from './types';

const DAYS = ['Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.', 'Dim.'];
const NEWL: Record<string, string> = { grp: 'Nouveau groupe', files: 'Nouvelle file', svi: 'Nouveau SVI', vm: 'Nouvelle boîte', user: 'Nouvel utilisateur' };
const FICHE = ['grp', 'files', 'svi', 'user', 'vm', 'snd'];
const tOf = (node: string) => (node === 'plan' ? 'plan' : node.includes(':') ? node.slice(0, node.indexOf(':')) : node);
const idOf = (node: string) => node.slice(node.indexOf(':') + 1);

export function PlanEditor({ V, night, client }: { V: any; night: boolean; client: string }) {
  const sx = V.sx; const g = sx.g; const s = V.s; const set = V.set;
  const view: 'sch' | 'list' | 'sim' = s.pv || (window.innerWidth < 700 ? 'list' : 'sch');
  const nodes = useMemo(() => buildPlan(g, sx), [g, sx]);
  const [q, setQ] = useState('');
  const [arrange, setArrange] = useState(0);
  const [fit, setFit] = useState(0);
  const [flash, setFlash] = useState<string | null>(null);
  const [sc, setSc] = useState<Scenario>(() => {
    const now = nowParis();
    return { num: g.SV.nums[0]?.id ?? '', date: now.date, time: timeOf(now.min), answer: false, keys: '' };
  });
  const sim = useMemo(() => (view === 'sim' && sc.num ? simulate(g, sc) : null), [view, sc, g]);

  // Hauteur : tout l'écran sous l'en-tête, comme dans Synapse.
  const box = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(620);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    // Ce qui suit le schéma dans la page (marges, barre de publication) est compté : une seule barre de défilement, celle de la page.
    const f = () => { const r = el.getBoundingClientRect(), z = zoomOf(el), sx = el.parentElement; let pad = sx ? (sx.getBoundingClientRect().bottom - r.bottom) / z : 0; for (let e = sx; e; e = e.parentElement) pad += parseFloat(getComputedStyle(e).paddingBottom) || 0; setH(Math.max(460, (window.innerHeight - r.top - window.scrollY) / z - pad - 2)); };
    f(); window.addEventListener('resize', f);
    // Un bandeau qui apparaît au-dessus décale le schéma : on remesure.
    const ro = new ResizeObserver(f); for (let p = el.previousElementSibling; p; p = p.previousElementSibling) ro.observe(p);
    const up = el.closest('.sh')?.querySelector('.chd'); if (up) ro.observe(up);
    return () => { ro.disconnect(); window.removeEventListener('resize', f); };
  }, [view]);

  const ping = useCallback((id: string | null) => { if (!id) return; setFlash(id); setTimeout(() => setFlash((x) => (x === id ? null : x)), 950); }, []);
  // Sélection : un bloc, ou une sortie « bloc::sortie ».
  const ed = g.ed;
  const selNode: string | null = ed ? `${ed.t}:${ed.id}` : s.psel ? String(s.psel).split('::')[0] : null;
  const selOut: string | null = ed && ed.f ? `${ed.t}:${ed.id}::${ed.f}` : s.psel && String(s.psel).includes('::') ? s.psel : null;
  const pick = useCallback((id: string | null) => {
    if (!id) { set({ psel: null, ed: null, dpt: '' }); return; }
    const t = tOf(id);
    if (view === 'sim') return;
    if (FICHE.includes(t)) { set({ psel: null, dpt: '' }); g.openEd(t, idOf(id)); }
    else set({ psel: id, ed: null, dpt: '' });
  }, [g, set, view]);
  const pickOut = useCallback((id: string, o: string) => {
    if (view === 'sim') return;
    const t = tOf(id);
    if (['grp', 'files', 'svi', 'user'].includes(t)) { set({ psel: null, dpt: '' }); g.openEd(t, idOf(id), o); }
    else set({ psel: `${id}::${o}`, ed: null, dpt: '' });
  }, [g, set, view]);
  const link = useCallback((id: string, o: string, d: Dest) => { setOut(g, id, o, d); ping(keyOf(d) ?? id); }, [g, ping]);
  const make = (d: Drag): Dest => {
    if (d.nw) { if (d.t === 'user') { sx.add.user(); return null; } const nid = g.quick(d.t); return { t: d.t, id: nid }; }
    if (d.t === 'ext') return { t: 'ext', num: d.num ?? '' };
    if (d.t === 'hang' || d.t === 'dir') return { t: d.t };
    return { t: d.t, id: d.id };
  };
  const onDrop = (id: string | null, o: string | null, d: Drag) => {
    dragNow.d = null;
    if (id && o) {
      if (!accepts(g, id, d)) { V.say(`${d.l} ne peut pas aller ici`); return; }
      const dest = make(d); if (!dest) return;
      link(id, o, dest);
      if (dest.t === 'ext' && !dest.num) pickOut(id, o);
      return;
    }
    if (d.nw && d.t !== 'user') { const dest = make(d); if (dest) { ping(keyOf(dest)); V.say(`${d.l} créé : relie-le depuis une sortie`); } return; }
    if (d.nw) { make(d); return; }
    const k = keyOf(make(d)); if (k && nodes.some((n) => n.id === k)) { ping(k); V.say('Déjà sur le schéma : relie-le en tirant une flèche depuis une sortie'); }
    else V.say('Lâche-le sur une sortie d’un bloc pour le relier');
  };
  // Clic dans la palette : relie la sortie choisie, sinon ouvre la fiche (ou crée).
  const clickItem = (d: Drag) => {
    if (selOut) { const [id, o] = selOut.split('::'); if (accepts(g, id, d)) { onDrop(id, o, d); return; } }
    if (d.nw) { if (d.t === 'user') sx.add.user(); else { const nid = g.quick(d.t); g.openEd(d.t, nid); } return; }
    if (d.id && FICHE.includes(d.t)) { set({ psel: null }); g.openEd(d.t, d.id); return; }
    V.say('Choisis d’abord une sortie sur le schéma, puis clique ici');
  };

  // Escape ferme le panneau de droite.
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && s.psel) set({ psel: null }); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [s.psel, set]);
  useEffect(() => () => set({ psel: null }), []); // eslint-disable-line react-hooks/exhaustive-deps

  const errs = sx.pb.probs.filter((p: any) => p.isErr).length; const warns = sx.pb.probs.length - errs;
  const setView = (v: string) => set({ pv: v, psel: null, ed: null });

  return (
    <div className="sx">
      <div className="sx-bar">
        <span className="seg sx-views" role="tablist" aria-label="Affichage">
          {([['sch', 'Schéma', Workflow], ['list', 'Liste', List], ['sim', 'Simuler', PhoneCall]] as const).map(([v, l, I]) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}><I size={14} />{l}</button>))}
        </span>
        <button className={`sx-chk ${errs ? 'bad' : warns ? 'warn' : 'ok'}`} onClick={sx.pb.toggle} title="Vérifications du brouillon">
          {errs || warns ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}{errs ? `${errs} à corriger` : warns ? `${warns} à vérifier` : 'Plan cohérent'}</button>
        <span className="xsp" />
        {view !== 'list' && <>
          <button className="btn sm2 ghost" onClick={() => setArrange((n) => n + 1)} title="Ranger tous les blocs automatiquement"><LayoutGrid size={14} />Ranger</button>
          <button className="ib" onClick={() => setFit((n) => n + 1)} aria-label="Recentrer le schéma" title="Recentrer"><Crosshair size={15} /></button></>}
        {sx.cl.off ? <button className="btn sm2 clbtn" onClick={sx.cl.toggle} aria-expanded={sx.cl.panel}><Lock size={14} />Fermer maintenant<Mode k="i" short /></button>
          : <button className="btn sm2" onClick={sx.cl.reopen}><RefreshCw size={14} />Rouvrir maintenant<Mode k="i" short /></button>}
      </div>

      {view === 'list' ? <PlanList g={g} sx={sx} nodes={nodes} pickOut={pickOut} pick={pick} selOut={selOut} /> : (
        <div className={`sx-main ${view === 'sim' ? 'sim' : ''}`} ref={box} style={{ height: h }}>
          {view !== 'sim' && <Palette g={g} q={q} setQ={setQ} selOut={selOut} nodes={nodes} onItem={clickItem} />}
          <div className="sx-cv">
            <ReactFlowProvider>
              <Canvas nodes={nodes} night={night} store={`plan.${client}`} sel={selNode} selOut={selOut} path={sim?.path ?? null} ro={view === 'sim'}
                fit={fit + (view === 'sim' ? 1000 : 0)} arrange={arrange} mini flash={flash}
                onSel={pick} onOut={pickOut} onLink={(id, o, to) => link(id, o, to ? destOf(to) : null)} onDrop={onDrop}
                accept={(id, o, d) => accepts(g, id, d)} />
            </ReactFlowProvider>
            {selOut && !ed && view === 'sch' && <p className="sx-hint" role="status"><ChevronRight size={13} />Clique un élément de la palette ou choisis à droite</p>}
          </div>
        </div>)}
      {/* Fiche d'un groupe, d'une file, d'un SVI... : dépliée sous le schéma, plus de volet latéral */}
      {view !== 'sim' && <div id="ied-slot">{s.psel && <PlanSlot><SidePanel g={g} sx={sx} nodes={nodes} sel={s.psel} set={set} onClose={() => set({ psel: null })} onLead={(id) => { ping(id); pick(id); }} /></PlanSlot>}</div>}

      {view === 'sim' && sim && <Side><SimPanel g={g} sc={sc} setSc={setSc} sim={sim} onStep={(n) => ping(n)} real={V.routeTest?.(sc.num)} /></Side>}
    </div>
  );
}

// Panneau fixe à droite, comme l'inspecteur des fiches : hors des blocs animés
// (une transformation ferait suivre la page à un élément en position fixe).
function PlanSlot({ children }: { children: React.ReactNode }) {
  const r = useRef<HTMLDivElement>(null);
  useEffect(() => { r.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, []);
  return <div className="ied" ref={r}>{children}</div>;
}
function Side({ children }: { children: React.ReactNode }) {
  const [el, setEl] = useState<Element | null>(null);
  useEffect(() => setEl(document.querySelector('.app') ?? document.body), []);
  return el ? createPortal(children, el) : null;
}

// ===== Palette (à gauche) =====
function Palette({ g, q, setQ, selOut, nodes, onItem }: { g: any; q: string; setQ: (v: string) => void; selOut: string | null; nodes: any[]; onItem: (d: Drag) => void }) {
  const SV = g.SV; const n = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const hit = (l: string, sub = '') => !q.trim() || n(`${l} ${sub}`).includes(n(q.trim()));
  const on = new Set(nodes.map((x) => x.id));
  const sec: { fam: Fam; l: string; items: (Drag & { sub: string; who?: string })[] }[] = [
    { fam: 'dist', l: 'Distribution', items: [
      ...SV.grp.map((x: any) => ({ t: 'grp', id: x.id, l: x.name, sub: `Groupe · ${x.ext}` })), { t: 'grp', nw: true, l: NEWL.grp, sub: '' },
      ...SV.files.map((x: any) => ({ t: 'files', id: x.id, l: x.name, sub: `File · ${x.ext}` })), { t: 'files', nw: true, l: NEWL.files, sub: '' },
      ...SV.svi.map((x: any) => ({ t: 'svi', id: x.id, l: x.name, sub: `SVI${x.ext ? ` · ${x.ext}` : ''}` })), { t: 'svi', nw: true, l: NEWL.svi, sub: '' }] },
    { fam: 'user', l: 'Personnes', items: [...g.UX.map((u: any) => ({ t: 'user', id: u.key, l: u.who, sub: `Poste ${u.ext}`, who: u.who })), { t: 'user', nw: true, l: NEWL.user, sub: '' }] },
    { fam: 'end', l: 'Fins', items: [
      ...SV.vm.map((x: any) => ({ t: 'vm', id: x.id, l: x.name, sub: `Boîte · ${x.ext}` })), { t: 'vm', nw: true, l: NEWL.vm, sub: '' },
      ...SV.snd.filter((x: any) => x.kind === 'ann').map((x: any) => ({ t: 'snd', id: x.id, l: x.name, sub: 'Annonce puis fin' })),
      { t: 'ext', l: 'Numéro externe', sub: 'Transfert' }, { t: 'dir', l: 'Annuaire vocal', sub: 'Dire un nom' }, { t: 'hang', l: 'Raccrocher', sub: 'Fin de l’appel' }] },
  ];
  const [o0, o1] = selOut ? selOut.split('::') : [null, null];
  const allow = o0 ? allowOf(g, o0) : null;
  return (
    <aside className="sx-pal" aria-label="Palette">
      <label className="sx-q"><Search size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher" aria-label="Chercher dans la palette" /></label>
      {selOut && <p className="sx-for"><span>Pour</span><b>{nodes.find((x) => x.id === o0)?.outs.find((x: any) => x.k === o1)?.l}</b></p>}
      <div className="sx-pl">
        {sec.map((S) => {
          const its = S.items.filter((it) => hit(it.l, it.sub));
          if (!its.length) return null;
          return (
            <div key={S.l} className="sx-ps" style={{ ['--tc' as string]: FAM[S.fam].c }}>
              <p className="sx-ph">{S.l}</p>
              {its.map((it, i) => {
                const I = ICON[it.t]; const off = !!allow && !allow.includes(it.t);
                return (
                  <button key={`${it.t}${it.id ?? ''}${it.nw ? 'n' : ''}${i}`} type="button" className={`sx-it ${it.nw ? 'nw' : ''} ${off ? 'off' : ''} ${it.id && on.has(`${it.t}:${it.id}`) ? 'in' : ''}`} draggable={!off}
                    style={it.t === 'hang' ? { ['--tc' as string]: FAM.stop.c } : it.t === 'ext' || it.t === 'dir' ? { ['--tc' as string]: FAM.out.c } : undefined}
                    onDragStart={(e) => { const d: Drag = { t: it.t, id: it.id, nw: it.nw, l: it.l }; dragNow.d = d; e.dataTransfer.setData(DND, JSON.stringify(d)); e.dataTransfer.effectAllowed = 'copyLink'; }}
                    onDragEnd={() => { dragNow.d = null; }}
                    onClick={() => onItem({ t: it.t, id: it.id, nw: it.nw, l: it.l })} title={off ? 'Pas possible pour cette sortie' : it.nw ? `Créer : ${it.l.toLowerCase()}` : 'Glisse sur une sortie, ou clique pour relier la sortie choisie'}>
                    {it.who ? <span className={`av ${hueOf(it.who)}`}>{iniOf(it.who)}</span> : <span className="sx-ic">{it.nw ? <Plus size={13} /> : <I size={13} />}</span>}
                    <span className="sx-il"><b>{it.l}</b>{it.sub && <small>{it.sub}</small>}</span>
                  </button>);
              })}
            </div>);
        })}
      </div>
    </aside>
  );
}

// ===== Panneau de droite : numéro, horaires, fin =====
function SidePanel({ g, sx, nodes, sel, set, onClose, onLead }: { g: any; sx: any; nodes: any[]; sel: string; set: (u: any) => void; onClose: () => void; onLead: (id: string) => void }) {
  const [node, out] = String(sel).split('::');
  const t = tOf(node);
  const n = t === 'n' ? g.SV.nums.find((x: any) => x.id === idOf(node)) : null;
  const o = t === 'plan' ? out || 'open' : 'd';
  const cur = t === 'n' || t === 'plan' ? curOut(g, node, o) : null;
  const dp = t === 'n' || t === 'plan' ? g.PK(cur, (v: Dest) => setOut(g, node, o, v), allowOf(g, node), t === 'plan' ? (o === 'open' ? 'Quand c’est ouvert' : 'Quand c’est fermé') : `Numéro ${n?.num ?? ''}`) : null;
  const I = ICON[t === 'n' ? 'num' : t] ?? ICON.raw;
  const leads = nodes.flatMap((x) => x.outs.filter((oo: any) => oo.to === node).map((oo: any) => ({ id: x.id, l: `${x.title}, ${oo.l.toLowerCase()}` })));
  const title = t === 'n' ? n?.num : t === 'plan' ? g.HPLAN.name : t === 'hang' ? 'Raccrocher' : t === 'dir' ? 'Annuaire vocal' : t === 'ext' ? idOf(node) || 'Numéro à saisir' : 'Destination Wazo';
  return (
    <div className="edw sx-side"><aside className="edp" aria-labelledby="sxt">
      <header className="edh"><span className="ni big"><I size={20} /></span>
        <div className="edtt"><span className="pk">{t === 'n' ? n?.type : t === 'plan' ? 'Horaires' : 'Fin'}</span><h2 id="sxt">{title}</h2>
          {(t === 'n' || t === 'plan') && <span className={`edst ${g.CHG[t === 'n' ? `nums:${n?.id}` : `plan:${o}`] ? 'chg' : 'ok'}`}><i />{g.CHG[t === 'n' ? `nums:${n?.id}` : `plan:${o}`] ? 'Modifié dans le brouillon' : 'Identique à la version publiée'}</span>}</div>
        <button className="ico" onClick={onClose} aria-label="Fermer"><X size={18} /></button></header>
      <div className="edb stg">
        {t === 'plan' && (<section className="eds">
          <div className="sx-now"><span className={`dot ${g.CL ? 'off' : g.OPEN ? 'ok' : ''}`} /><b>{sx.hz.nowL}</b></div>
          <p className="mute sx-sm">{sx.hz.planSum}</p>
          <div className="sx-acts"><button className="btn sm2" onClick={() => set({ tab: 'hor', psel: null })}><Clock size={14} />Modifier les horaires</button></div>
          <span className="seg sx-br" role="tablist" aria-label="Branche">{[['open', 'Ouvert'], ['closed', 'Fermé']].map(([k, l]) => (
            <button key={k} role="tab" aria-selected={o === k} className={o === k ? 'on' : ''} onClick={() => set({ psel: `plan::${k}`, dpt: '' })}>{l}</button>))}</span>
        </section>)}
        {dp && <section className="eds"><h3 aria-level={2}>Où va l’appel<Mode k="d" /></h3><DestPicker dp={dp} /></section>}
        {t === 'n' && n?.type !== 'Principal' && <section className="eds"><button className="btn sm2 dang" onClick={() => { g.rmNum(n.id); set({ psel: null }); }}>Rendre ce numéro à l’opérateur</button></section>}
        {t !== 'n' && t !== 'plan' && <section className="eds"><h3 aria-level={2}>Y mènent</h3>
          {leads.length ? <div className="sx-leads">{leads.map((x, i) => <button key={i} className="chip" onClick={() => onLead(x.id)}>{x.l}</button>)}</div> : <p className="mute">Rien n’y mène.</p>}</section>}
      </div>
    </aside></div>
  );
}

// ===== Simulation =====
function SimPanel({ g, sc, setSc, sim, onStep, real }: { real?: React.ReactNode; g: any; sc: Scenario; setSc: (s: Scenario) => void; sim: Sim; onStep: (n: string) => void }) {
  const viaSvi = [...sim.path.nodes].some((n) => n.startsWith('svi:'));
  const last = sim.steps[sim.steps.length - 1];
  const today = nowParis().date, at = moment(sc.date, sc.time);
  // Prochain jour de ce nom, ou prochain jour férié des horaires du plan.
  const next = (ok: (a: ReturnType<typeof moment>) => boolean) => { for (let i = 0; i < 366; i++) { const d = addDays(today, i); if (ok(moment(d, '00:00'))) return d; } return today; };
  const hol: string[] = g.HPLAN?.hol ?? [], ferie = hol.includes(at.dd);
  return (
    <div className="edw sx-side"><aside className="edp" aria-labelledby="sxs">
      <header className="edh"><span className="ni big"><PhoneCall size={20} /></span>
        <div className="edtt"><span className="pk">Simulation</span><h2 id="sxs">Un appel arrive</h2></div></header>
      <div className="edb">
        <section className="eds sx-sc">
          <label className="fl"><span>Numéro appelé</span><select className="in" value={sc.num} onChange={(e) => setSc({ ...sc, num: e.target.value })}>
            {g.SV.nums.map((n: any) => <option key={n.id} value={n.id}>{n.num} · {n.type}</option>)}</select></label>
          <div className="fl"><span>Jour</span><span className="seg sx-days">{DAYS.map((d, i) => { const on = !ferie && at.wd === i; return <button key={d} className={on ? 'on' : ''} aria-pressed={on} onClick={() => setSc({ ...sc, date: next((a) => a.wd === i && !hol.includes(a.dd)) })}>{d}</button>; })}
            {hol.length > 0 && <button className={ferie ? 'on' : ''} aria-pressed={ferie} onClick={() => setSc({ ...sc, date: next((a) => hol.includes(a.dd)) })}>Férié</button>}</span></div>
          <label className="fl"><span>Date</span><input className="in mono" type="date" value={sc.date} onChange={(e) => { if (e.target.value) setSc({ ...sc, date: e.target.value }); }} /></label>
          <label className="fl"><span>Heure</span><input className="in mono" type="time" value={sc.time} onChange={(e) => { if (e.target.value) setSc({ ...sc, time: e.target.value }); }} /></label>
          <div className="fl"><span>Quand ça sonne</span><span className="seg">{[[false, 'Personne ne décroche'], [true, 'Quelqu’un décroche']].map(([v, l]) => (
            <button key={String(v)} className={sc.answer === v ? 'on' : ''} aria-pressed={sc.answer === v} onClick={() => setSc({ ...sc, answer: v as boolean })}>{l as string}</button>))}</span></div>
          {real && <div className="dg-top">{real}</div>}
          {viaSvi && <label className="fl"><span>Touches tapées dans le SVI</span><input className="in mono" value={sc.keys} onChange={(e) => setSc({ ...sc, keys: e.target.value })} placeholder="1" inputMode="numeric" /></label>}
        </section>
        {sim.before && <section className="eds sx-ba"><h3 aria-level={2}><RefreshCw size={15} />Avec ce brouillon</h3><Chain before={sim.before} after={sim.after} /></section>}
        <section className="eds"><h3 aria-level={2}><Play size={15} />Parcours</h3>
          <ol className="sx-steps">{sim.steps.map((st, i) => (
            <li key={i} className={`${st.end ? 'end' : ''} ${st.bad ? 'bad' : ''}`} style={{ animationDelay: `${i * 0.07}s` }}>
              <button onClick={() => onStep(st.node)}><span className="num">{i + 1}</span>{st.l}</button></li>))}</ol>
          {last && <p className={`sx-res ${last.bad ? 'bad' : 'ok'}`}>{last.bad ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}{last.bad ? 'À corriger dans le plan' : 'L’appel trouve une issue'}</p>}
        </section>
      </div>
    </aside></div>
  );
}

// ===== Vue liste (comme la vue « À configurer » de Synapse) =====
function PlanList({ g, sx, nodes, pick, pickOut, selOut }: { g: any; sx: any; nodes: any[]; pick: (id: string) => void; pickOut: (id: string, o: string) => void; selOut: string | null }) {
  const by = new Map(nodes.map((n) => [n.id, n]));
  const groups: [string, string[]][] = [
    ['Numéros entrants', ['n']], ['Horaires', ['plan']], ['Groupes', ['grp']], ['Files d’attente', ['files']], ['SVI', ['svi']], ['Utilisateurs', ['user']], ['Fins', ['vm', 'snd', 'ext', 'dir', 'hang', 'raw']],
  ];
  return (
    <div className="sx-list stg">
      {groups.map(([l, ts]) => {
        const ns = nodes.filter((n) => ts.includes(tOf(n.id)));
        if (!ns.length) return null;
        return (
          <section key={l} className="sx-ls"><header><h3 aria-level={2}>{l}</h3><span className="num">{ns.length}</span></header>
            {ns.map((n) => { const I = n.icon; return (
              <div key={n.id} className={`sx-lr ${n.chg ? 'chg' : ''}`} style={{ ['--tc' as string]: FAM[n.fam as Fam].c }}>
                {n.who ? <span className={`av ${hueOf(n.who)}`}>{iniOf(n.who)}</span> : <span className="sx-ic"><I size={14} /></span>}
                <div className="sx-lb">
                  <button className="lname" onClick={() => pick(n.id)}><b className={tOf(n.id) === 'n' ? 'mono' : ''}>{n.title}</b></button><small>{n.type}{n.sum ? ` · ${n.sum}` : ''}</small>
                  {n.warn && <small className="sx-lw"><AlertTriangle size={12} />{n.warn}</small>}
                  {n.outs.length > 0 && <dl>{n.outs.map((o: any) => (
                    <div key={o.k} className="contents"><dt>{o.l}</dt>
                      <dd><button className={`sx-to ${o.to ? '' : o.need ? 'need' : 'opt'} ${selOut === `${n.id}::${o.k}` ? 'on' : ''}`} onClick={() => pickOut(n.id, o.k)}>
                        {o.to ? <>{o.soft ? 'Par défaut : ' : ''}{by.get(o.to)?.title ?? g.dl(destOf(o.to))}</> : o.need ? 'Non branchée' : 'Rien'}<ChevronRight size={13} /></button></dd></div>))}</dl>}
                </div>
                {n.chg && <span className="sb-chg" title="Modifié dans le brouillon" />}
              </div>); })}
          </section>);
      })}
    </div>
  );
}
