'use client';
// Écrans du brouillon en « liste + panneau » : la liste reste à gauche, la fiche
// de l'élément choisi s'ouvre dans le panneau de droite. Les données et les
// actions viennent du moteur des services (V.sx), rien n'est dupliqué.
import { useEffect, useState } from 'react';
import { CalendarClock, Hash, ListOrdered, Music, Play, Plus, Search, Square, Users, Voicemail, Workflow } from '@/components/icons';
import { Person, pmode, ptabOf } from '@/components/services/Person';
import { HorView, InspectorView, NumsView } from '@/components/services/views';
import { GrpOrFile } from '@/components/Help';
import { LHead, LList, LP, LRow } from './ListPanel';
import './lp.css';

export type LpTab = 'grp' | 'files' | 'svi' | 'vm' | 'snd' | 'users';
export const LP_TABS: string[] = ['grp', 'files', 'svi', 'vm', 'snd', 'users'];
const ED_TYPE: Record<LpTab, string> = { grp: 'grp', files: 'files', svi: 'svi', vm: 'vm', snd: 'snd', users: 'user' };
const ADD: Record<LpTab, [string, string] | null> = {
  grp: ['grp', 'Nouveau groupe'], files: ['files', 'Nouvelle file'], svi: ['svi', 'Nouveau SVI'], vm: ['vm', 'Nouvelle boîte vocale'], snd: null, users: ['user', 'Ajouter un utilisateur'],
};
const ICON: Record<LpTab, React.ComponentType<{ size?: number }>> = { grp: Users, files: ListOrdered, svi: Workflow, vm: Voicemail, snd: Music, users: Users };
const ST_DOT: Record<string, string> = { ok: 'ok', call: 'call', ring: 'ring', off: 'off', fail: 'warn', none: 'off', dnd: 'off' };

interface Step { t: string; l: string; s?: string; end?: boolean }
const secs = (x: string) => parseInt(String(x), 10) || 0;

// Parcours d'un appel, calculé depuis la ligne choisie et sa fiche.
function stepsFor(tab: LpTab, r: any, ed: any): Step[] {
  if (!r) return [];
  if (tab === 'grp') {
    const ring = secs(r.ring), mem = r.mem || [], all = r.strat === 'Tous en même temps';
    if (!mem.length) return [{ t: '0 s', l: 'Personne', s: 'dans le groupe' }, { t: '0 s', l: r.over.l, s: 'prend l’appel', end: true }];
    const ring1 = all ? [{ t: '0 s', l: mem.map((m: any) => m.who).join(', '), s: mem.length > 1 ? 'sonnent ensemble' : 'sonne' }]
      : mem.map((m: any, i: number) => ({ t: `${i * ring} s`, l: m.who, s: 'sonne' }));
    return [...ring1, { t: `${(all ? 1 : mem.length) * ring} s`, l: r.over.l, s: 'prend l’appel', end: true }];
  }
  if (tab === 'files') {
    const mem = r.mem || [];
    return [
      { t: '0 s', l: 'L’appelant attend', s: r.pos === 'Position annoncée' ? 'sa position est annoncée' : 'en musique' },
      { t: '0 s', l: mem.length ? mem.map((m: any) => m.who).join(', ') : 'Aucun agent', s: mem.length ? r.strat.toLowerCase() : '' },
      { t: r.max, l: r.over.l, s: 'si personne n’a répondu', end: true },
    ];
  }
  if (tab === 'svi') {
    return [
      { t: '0 s', l: r.greet, s: 'jouée' },
      ...(r.keys || []).map((k: any) => ({ t: `touche ${k.k}`, l: k.l, s: '' })),
      { t: 'rien tapé', l: r.timeout.l, s: 'prend l’appel', end: true },
    ];
  }
  if (tab === 'users') {
    if (r.hasFwd) return [{ t: '0 s', l: 'Renvoi immédiat', s: '' }, { t: '0 s', l: r.fwd, s: 'sonne', end: true }];
    const d = (ed?.dests || []) as any[];
    return [{ t: '0 s', l: `Poste ${r.ext}`, s: r.model ? `(${r.model}) sonne` : 'sonne' }, ...d.map((x, i) => { const w = /^(Si pas de réponse) en (.+)$/.exec(x.l); return { t: w ? w[2] : x.l, l: x.dl, s: w ? 'si pas de réponse' : '', end: i === d.length - 1 }; })];
  }
  return [];
}

function Parcours({ steps, title }: { steps: Step[]; title: string }) {
  const [play, setPlay] = useState(0);
  const STEP = 0.75;
  if (!steps.length) return null;
  return (
    <section className="lsec">
      <div className="lsech"><p className="lbl">{title}</p>
        <button className="btn sm2 ghost ltest" onClick={() => setPlay(play ? 0 : play + 1)}>{play ? <Square size={11} /> : <Play size={11} />}{play ? 'Arrêter' : 'Tester'}</button></div>
      <div key={play} className={`ltl ${play ? 'play' : ''}`} style={{ ['--dur' as any]: `${(steps.length - 1) * STEP}s` }}>
        <span className="fill" />
        {steps.map((s, i) => (
          <div key={i} className={`lstp ${s.end ? 'end' : ''}`} style={{ ['--dl' as any]: `${i * STEP}s` }}>
            <span className="t num">{s.t}</span><span><b>{s.l}</b> {s.s}</span>
          </div>))}
      </div>
    </section>
  );
}

function rowView(tab: LpTab, r: any) {
  switch (tab) {
    case 'grp': return { title: r.name, sub: `${r.strat} · ${r.ring} → ${r.over.l}`, mono: r.ext, avs: r.mem };
    case 'files': return { title: r.name, sub: `${r.strat} · ${r.max} → ${r.over.l}`, mono: r.ext, avs: r.mem };
    case 'svi': return { title: r.name, sub: `${r.nk} touche${r.nk > 1 ? 's' : ''} · rien tapé → ${r.timeout.l}`, mono: r.ext };
    case 'vm': return { title: r.name, sub: `${r.kindL} · ${r.mailL}`, mono: r.ext, avs: r.mem };
    case 'snd': return { title: r.name, sub: `${r.kindL} · ${r.refsTxt}`, mono: r.dur };
    case 'users': return { title: r.who, sub: r.hasFwd ? `Renvoi → ${r.fwd}` : r.model || r.role, mono: r.ext, ini: r.ini, hue: r.hue, dot: ST_DOT[r.st] || 'off' };
  }
}

export function EngineLP({ V, tab }: { V: any; tab: LpTab }) {
  const sx = V.sx, rows: any[] = sx.L[tab] || [];
  const ed = sx.ed, cur = V.s.ed as { t: string; id: string } | null;
  const mine = !!(cur && cur.t === ED_TYPE[tab]);
  const selId = mine ? cur!.id : null;
  const idOf = (r: any) => (tab === 'users' ? r.key : r.id);
  const sel = rows.find((r) => idOf(r) === selId);
  const Icon = ICON[tab];
  // En arrivant sur l'écran, la première fiche s'ouvre : le panneau n'est jamais vide.
  useEffect(() => {
    if (!mine && rows.length) rows[0].open();
  }, [tab, mine, rows.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = ADD[tab];
  const steps = stepsFor(tab, sel, ed);
  const path = steps.length > 0 && <div className="lpar"><Parcours steps={steps} title="Parcours d’un appel" /></div>;
  return (
    <div className="lp">
      <div className="ltool">
        <label className="lsrch"><Search size={15} /><input type="search" value={sx.q} onChange={sx.setQ} placeholder="Rechercher" aria-label="Rechercher" /></label>
        <span className="lcount"><b className="num">{sx.n[tab]}</b> {sx.u[tab]}</span>
        <span style={{ flex: 1 }} />
        {add && <button className="btn pri" onClick={sx.add[add[0]]}><Plus size={16} />{add[1]}</button>}
        {tab === 'snd' && <button className="btn pri" onClick={sx.add.snd}><Plus size={16} />Ajouter un son</button>}
      </div>
      <div className="lwrap">
        <LList>
          {rows.map((r, i) => {
            const v = rowView(tab, r)!, on = idOf(r) === selId;
            return (
              <button key={idOf(r)} role="option" aria-selected={on} className={`lrow ${on ? 'on' : ''} ${r.chg ? 'mod' : ''} ${r.fr || ''}`} style={{ animationDelay: `${Math.min(i * 30, 240)}ms` }} onClick={r.open}>
                {v.ini ? <span className={`av ${v.hue}`}>{v.ini}</span> : <span className="lic"><Icon size={17} /></span>}
                <span className="ltx"><b>{v.title}</b><small>{v.sub}</small></span>
                {v.avs && v.avs.length > 0 && <span className="lstk">{v.avs.slice(0, 3).map((m: any, j: number) => <span key={j} className={`av ${m.hue}`} style={{ ['--i' as any]: j }} title={m.who}>{m.ini}</span>)}</span>}
                <span className="num lmono">{v.mono}</span>
                {v.dot && <span className={`dot ${v.dot}`} />}
                <span className="lmk" />
              </button>);
          })}
          {!rows.length && <p className="mute lnone">{sx.none[tab] || 'Rien pour l’instant.'}</p>}
        </LList>
        <div className="lpan">
          {mine && ed.on ? (
            <div key={selId} className="lpanin">
              <header className="lph">
                {sel?.ini ? <span className={`av big ${sel.hue}`}>{sel.ini}</span> : <span className="lic big"><Icon size={21} /></span>}
                <span className="ltx"><span className="pk">{ed.kind}<GrpOrFile t={tab} /></span><b className="lpt">{ed.title}</b></span>
                {(tab !== 'users' || pmode(ptabOf(V.s)) === 'd') && <span className={`edst ${ed.stateCls}`}><i />{ed.stateL}</span>}
              </header>
              {tab === 'users' && V.person ? <Person V={V} path={path} /> : <>{path}<InspectorView V={V} inline /></>}
            </div>
          ) : <p className="mute lnone">Choisis un élément dans la liste.</p>}
        </div>
      </div>
    </div>
  );
}

// Numéros entrants : la liste des numéros, la destination du numéro choisi dans le panneau.
export function NumsLP({ V }: { V: any }) {
  const nu = V.sx.nu, rows: any[] = nu.rows || [];
  const cur = rows.find((r) => r.sel);
  useEffect(() => { if (!cur && rows.length) rows[0].edit(); }, [cur, rows.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return <LP panelKey={cur?.id ?? null}
    tool={<>
      <label className="lsrch"><Search size={15} /><input type="search" value={V.sx.q} onChange={V.sx.setQ} placeholder="Rechercher un numéro" aria-label="Rechercher un numéro" /></label>
      <span className="lcount"><b className="num">{V.sx.n.nums}</b> {V.sx.u.nums}</span><span style={{ flex: 1 }} />
      <input className="in mono" inputMode="tel" placeholder="02 41 00 00 00" value={nu.numIn} onChange={nu.setNumIn} aria-label="Numéro à ajouter" style={{ width: 170 }} />
      <button className="btn pri" onClick={nu.add}><Plus size={16} />Ajouter le numéro</button></>}
    list={rows.map((n, i) => <LRow key={n.id} i={i} on={!!n.sel} mod={!!n.chg} onClick={() => { if (!n.sel) n.edit(); }} icon={<Hash size={17} />} title={<span className="mono">{n.num}</span>} sub={`${n.type} → ${n.l}`} />)}
    panel={cur ? <>
      <LHead big={<span className="lic big"><Hash size={21} /></span>} kind={cur.type} title={<span className="mono">{cur.num}</span>} state={<span className="st"><span className={`dot ${cur.l === 'Non attribué' ? 'warn' : 'ok'}`} />{cur.l}</span>} />
      {V.diag && <div className="lpar">{V.diag({ num: cur.id })}</div>}
      <div className="lnums" data-pop-inline><NumsView V={V} /></div></> : <p className="mute lnone">Choisis un numéro dans la liste.</p>} />;
}

// Horaires : les jeux d'horaires à gauche, la semaine du jeu choisi dans le panneau.
export function HorLP({ V }: { V: any }) {
  const hz = V.sx.hz, sets: any[] = hz.sets || [];
  const cur = sets.find((h) => h.cls === 'on') ?? sets[0];
  return <LP panelKey={cur?.l ?? null}
    list={sets.map((h, i) => <LRow key={i} i={i} on={h === cur} onClick={h.pick} icon={<CalendarClock size={17} />} title={h.l} sub={h.plan ? 'Utilisé par le plan d’appel' : 'Jeu d’horaires'} dot={h.plan ? 'ok' : ''} />)}
    panel={<>
      <LHead big={<span className="lic big"><CalendarClock size={21} /></span>} kind={hz.isPlan ? 'Horaires du plan d’appel' : 'Jeu d’horaires'} title={hz.name} state={<span className="st"><span className={`dot ${hz.isPlan ? 'ok' : ''}`} />{hz.sum}</span>} />
      <div className="lhor"><HorView V={V} /></div></>} />;
}
