'use client';
// Écrans d'exploitation d'un client (postes à attribuer, touches, présence,
// lignes, filtrage, standard, interception, services, activité, sécurité,
// raccordement). Même gabarit que la maquette Version Phénix, données lues en
// direct dans Wazo par /clients/:id/ops/:écran.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft, ArrowUpRight, Ban, BookUser, Car, Cpu, FileText, Filter, Hash, Headphones, Loader2, Mail, Megaphone, Mic,
  Pause, Pencil, PhoneCall, PhoneIncoming, PhoneMissed, Play, Plus, RefreshCw, Route, Shield, ShieldAlert, Sparkles, UserRound, Users, Video, Wifi, X,
} from '@/components/icons';
import { api } from '@/lib/api';
import { hueOf, iniOf } from '@/components/services/engine';
import { Keys } from './Keys';
import { Presence } from './Presence';
import { Help } from '@/components/Help';
import { FEATURE_ADD, FEATURE_TAB, FeatureEditor, type FKind } from './FeatureEditor';
import { LGroup, LHead, LP, LRow, LSec } from '@/components/lp/ListPanel';

type P = { uuid: string | null; who: string; ext: string; st: string };
const LIVE = ['live', 'sb', 'park', 'conf'];

function Av({ who, cls = '' }: { who: string; cls?: string }) { return <span className={`av ${hueOf(who)} ${cls}`}>{iniOf(who)}</span>; }
function Rule({ children }: { children: React.ReactNode }) { return <p className="rule"><Sparkles size={14} />{children}</p>; }
function Soft({ err }: { err?: string | null }) { return err ? <p className="hint warn2" role="status">{err}</p> : null; }
function Empty({ children }: { children: React.ReactNode }) { return <p className="mute empty2">{children}</p>; }
function Everyone({ n }: { n: number }) {
  return <span className="node t-user"><span className="ni"><Users size={16} /></span><span className="nt"><b>Tout le monde</b><small>{n} personne{n > 1 ? 's' : ''}</small></span></span>;
}
function Mem({ p }: { p: P }) { return <span className="lmem"><Av who={p.who} /><b>{p.who}</b>{p.ext && <span className="mono">{p.ext}</span>}{p.st && <span className={`dot ${p.st}`} />}</span>; }
function Kpis({ rows }: { rows: [string, string][] }) { return <div className="lkpis">{rows.map(([l, v]) => <div key={l}><small>{l}</small><b>{v}</b></div>)}</div>; }
// Frise d'étapes (parcours d'un appel), rejouable avec « Tester ».
export function Steps({ steps, test }: { steps: { t: string; l: string; s?: string; end?: boolean }[]; test?: boolean }) {
  const [play, setPlay] = useState(0);
  return (<div className="lstps">{test && <button className="btn sm2 ghost ltest" onClick={() => setPlay(play ? 0 : 1)}>{play ? 'Arrêter' : 'Tester'}</button>}
    <div key={play} className={`ltl ${play ? 'play' : ''}`} style={{ ['--dur' as any]: `${(steps.length - 1) * 0.75}s` }}><span className="fill" />
      {steps.map((x, i) => <div key={i} className={`lstp ${x.end ? 'end' : ''}`} style={{ ['--dl' as any]: `${i * 0.75}s` }}><span className="t num">{x.t}</span><span><b>{x.l}</b> {x.s}</span></div>)}</div></div>);
}
function Person({ p, pk }: { p: P; pk?: string }) {
  return <span className="node t-user"><Av who={p.who} /><span className="nt">{pk && <span className="pk">{pk}</span>}<b>{p.who}</b>{p.ext && <small className="mono">{p.ext}</small>}</span>{p.st !== 'none' && <span className={`dot ${p.st}`} />}</span>;
}

export function OpsTab({ tab, id, isGc, say, onPoste, keyFocus }: { keyFocus?: { uuid: string; pos: number } | null; tab: string; id: string; isGc: boolean; say: (t: string) => void; onPoste: (ext: string) => void }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [play, setPlay] = useState<string | null>(null);
  const [asg, setAsg] = useState<Record<string, string>>({});
  const [ed, setEd] = useState<{ kind: FKind; fid: string | null } | null>(null);
  const [fx, setFx] = useState<{ id: string | null; num: string; email: string } | null>(null);
  const [fxDel, setFxDel] = useState<string | null>(null);
  const [pk, setPk] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const base = `/clients/${id}/ops`;

  const load = useCallback((quiet = false) => {
    if (tab === 'keys') return Promise.resolve(); // l'écran Touches lit ses propres données (Keys.tsx)
    if (tab === 'pres') return Promise.resolve(); // l'écran Presence lit ses propres données
    if (!quiet) { setD(null); setErr(''); }
    return api(`${base}/${tab}`).then((r) => { setD(r); setErr(''); }).catch((e) => setErr(e.message));
  }, [base, tab]);

  useEffect(() => { load(); }, [load]);
  // Les écrans « en direct » se rafraîchissent seuls toutes les 5 secondes.
  useEffect(() => { if (!LIVE.includes(tab)) return; const t = setInterval(() => load(true), 5000); return () => clearInterval(t); }, [tab, load]);
  useEffect(() => () => { audio.current?.pause(); }, [tab]);
  useEffect(() => { setEd(null); setFx(null); setPk(null); }, [tab]);

  async function run(label: string, ok: string, fn: () => Promise<any>) {
    setBusy(label);
    try { const r = await fn(); if (r && typeof r === 'object' && !('ok' in r)) setD(r); else await load(true); say(ok); }
    catch (e: any) { say(`Échec : ${e.message}`); }
    setBusy('');
  }
  function listen(cdr: number, rec: string) {
    const k = `${cdr}/${rec}`;
    if (play === k) { audio.current?.pause(); setPlay(null); return; }
    audio.current?.pause();
    const a = new Audio(`/api${base}/rec/${cdr}/${rec}`); audio.current = a; setPlay(k);
    a.onended = () => setPlay(null); a.onerror = () => { setPlay(null); say('Lecture impossible : Wazo n’a pas fourni le fichier'); };
    a.play().catch(() => setPlay(null));
  }

  // La fiche d'édition se déplie juste sous la barre d'outils, dans la page.
  const edEl = ed && <FeatureEditor id={id} kind={ed.kind} fid={ed.fid} onClose={() => setEd(null)} onDone={() => load(true)} say={say} />;
  const head = (
    <><div className="opsbar">
      {LIVE.includes(tab) ? <span className="livep"><i />En direct</span> : <span />}
      <span className="oright">
        <button className="btn ghost sm2" onClick={() => load(true)} aria-label="Relire dans Wazo"><RefreshCw size={14} />Relire</button>
        {tab === 'fax' && <button className="btn pri sm2 addb" onClick={() => { setFxDel(null); setFx({ id: null, num: '', email: '' }); }}><Plus size={14} />Nouveau fax</button>}
        {FEATURE_TAB[tab] && <button className="btn pri sm2 addb" onClick={() => setEd({ kind: FEATURE_TAB[tab], fid: null })}><Plus size={14} />{FEATURE_ADD[FEATURE_TAB[tab]]}</button>}
      </span>
    </div></>
  );
  // Bouton « Modifier » d'un élément, et fiche d'édition ouverte.
  const edit = (fid: string | number, name: string) => FEATURE_TAB[tab] && <button className="btn sm2" onClick={() => setEd({ kind: FEATURE_TAB[tab], fid: String(fid) })} aria-label={`Modifier ${name}`}><Pencil size={14} />Modifier</button>;
  // Liste + panneau : la liste à gauche, l'élément choisi (le premier par défaut) à droite.
  function lp(items: any[], o: { id: (x: any) => string; row: (x: any) => any; panel: (x: any) => React.ReactNode; empty: string; groups?: [string, (x: any) => boolean][]; create?: { title: string; node: React.ReactNode } | null }) {
    // Création en cours : une ligne fantôme en tête de liste, le formulaire dans le panneau.
    const mk = o.create !== undefined ? o.create : (ed && ed.fid === null ? { title: FEATURE_ADD[ed.kind], node: edEl } : null);
    if (!items.length && !mk) return <Empty>{o.empty}</Empty>;
    const cur = mk ? null : items.find((x) => o.id(x) === pk) ?? items[0], cid = cur ? o.id(cur) : '';
    let n = 0;
    const pick = (k: string) => { setPk(k); setEd(null); if (fx) { setFx(null); setFxDel(null); } };
    const one = (x: any) => { const r = o.row(x); const k = o.id(x); return <LRow key={k} i={n++} on={k === cid} onClick={() => pick(k)} {...r} />; };
    const list = o.groups ? o.groups.map(([l, f]) => { const xs = items.filter(f); return xs.length ? <div key={l} style={{ display: 'contents' }}><LGroup label={l} n={xs.length} />{xs.map(one)}</div> : null; }) : items.map(one);
    const ghost = mk && <LRow key="__new" i={0} on onClick={() => {}} icon={<Plus size={17} />} title={mk.title} sub="Pas encore créé" subTone="warn" />;
    const editing = !!(ed && cur && ed.fid === cid);
    return <LP panelKey={mk ? '__new' : editing ? `${cid}-ed` : cid} list={<>{ghost}{list}</>} panel={mk ? mk.node : editing ? edEl : o.panel(cur)} />;
  }
  if (tab === 'keys') return <Keys id={id} say={say} focus={keyFocus} />;
  if (tab === 'pres') return <Presence id={id} say={say} />;
  if (err) return <>{head}<p className="err">{err}</p></>;
  if (!d) return <>{head}<p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture dans Wazo…</p></>;

  const view = (() => { switch (tab) {
    // ===== À attribuer =====
    case 'prov': {
      const steps = ['Le poste est branché', 'Il demande sa configuration', 'On l’attribue à une ligne', 'Wazo lui envoie ses réglages', 'Il s’enregistre'];
      const items = [...d.detected.map((x: any) => ({ k: 'd' + x.id, det: x })), ...d.running.map((r: any) => ({ k: 'r' + r.id, run: r }))];
      return (<>{head}<Soft err={d.netErr} />
        {lp(items, { id: (x: any) => x.k, empty: 'Aucun poste en attente.',
          groups: [['Détectés, en attente d’attribution', (x: any) => !!x.det], ['En cours de mise en service', (x: any) => !!x.run]],
          row: (x: any) => x.det ? { icon: <Cpu size={17} />, title: <span className="mono">{x.det.mac}</span>, sub: `${x.det.model} · ${x.det.borne ? `${x.det.used} / ${x.det.max} lignes` : x.det.src === 'reseau' ? 'détecté sur le réseau' : 'chez ce client'}`, dot: 'warn' }
            : { icon: <Wifi size={17} />, title: x.run.who, sub: x.run.waiting ? 'Pas encore présenté au serveur' : steps[x.run.step], subTone: x.run.waiting ? 'warn' : undefined, dot: x.run.waiting ? 'warn' : 'ring' },
          panel: (x: any) => x.det ? (<>
            <LHead big={<span className="lic big"><Cpu size={21} /></span>} kind={`${x.det.model} · ${x.det.ip}`} title={<span className="mono">{x.det.mac}</span>} state={<span className="st"><span className="dot warn" />À attribuer</span>} />
            <div className="lbody">
              <LSec wide><div className="lrowf"><div className="hrow lasg" style={{ flex: 1, minWidth: 260 }}><span className="mono" hidden>{x.det.mac}</span>
                  <label className="fl"><span>Attribuer à</span><select className="in" value={asg[x.det.id] ?? ''} onChange={(e) => setAsg({ ...asg, [x.det.id]: e.target.value })} aria-label={`Ligne pour le poste ${x.det.mac}`}>
                    <option value="">Choisir une ligne libre</option>{d.free.map((l: any) => <option key={l.lineId} value={l.lineId}>{l.ext} · {l.who}</option>)}</select></label>
                  <button className="btn pri" disabled={!asg[x.det.id] || !!busy} onClick={() => run('asg', `Poste ${x.det.mac} attribué`, () => api(`${base}/prov/assign`, { method: 'POST', body: { deviceId: x.det.id, lineId: Number(asg[x.det.id]) } }))}>{busy === 'asg' ? <Loader2 size={14} className="spin" /> : null}Attribuer</button>
                  {d.free.length === 0 && <p className="hint">Aucune ligne libre : crée d’abord un utilisateur.</p>}
                </div></div></LSec>
            </div></>) : (<>
            <LHead big={<span className="lic big"><Wifi size={21} /></span>} kind={`${x.run.model} · ${x.run.mac}`} title={x.run.who} state={<span className="st"><span className={`dot ${x.run.waiting ? 'warn' : 'ring'}`} />Mise en service</span>} />
            <div className="lbody"><LSec wide label="Étapes">
              <Steps steps={steps.map((l, i) => ({ t: `${i + 1}`, l, s: i < x.run.step ? 'fait' : i === x.run.step ? (x.run.waiting ? 'en attente' : 'en cours') : '', end: i === x.run.step }))} />
              {x.run.waiting && <p className="hint">Vérifie l’adresse de provisioning dans le poste (ou l’option DHCP 66) : elle doit être le lien de provisioning, avec la clé du client et le « / » final.</p>}
            </LSec></div></>) })}
      </>);
    }

    // ===== Filtrage d'appels =====
    case 'filt':
      return (<>{head}
        {lp(d.filters, { id: (f: any) => String(f.id), empty: 'Aucun filtrage d’appels chez ce client.',
          row: (f: any) => ({ icon: <Filter size={17} />, title: f.boss.map((b: P) => b.who).join(', ') || f.name, sub: `Filtré par ${f.secr.map((p: P) => p.who).join(', ') || 'personne'}${f.enabled ? '' : ' · désactivé'}`, mono: f.boss[0]?.ext, dot: f.enabled ? 'ok' : 'off' }),
          panel: (f: any) => (<>
            <LHead big={<span className="lic big"><Filter size={21} /></span>} kind={`Filtrage · ${f.strategy}`} title={f.name} state={<>{edit(f.id, f.name)}<span className="st"><span className={`dot ${f.enabled ? 'ok' : 'off'}`} />{f.enabled ? 'Actif' : 'Désactivé'}</span></>} />
            <div className="lbody">
              <LSec wide label="Parcours d’un appel"><Steps test steps={[{ t: '0 s', l: `Un appel pour ${f.boss.map((b: P) => b.who).join(', ') || 'personne'}`, s: 'arrive' },
                { t: '0 s', l: f.secr.map((p: P) => p.who).join(', ') || 'Aucun assistant', s: f.secr.length > 1 ? 'sonnent d’abord' : 'sonne d’abord' },
                { t: f.timeout ? `${f.timeout} s` : 'ensuite', l: f.boss.map((b: P) => b.who).join(', '), s: 'si l’assistant le passe', end: true }]} /></LSec>
              <LSec label={f.secr.length > 1 ? 'Assistants' : 'Assistant'}><div className="lmems">{f.secr.length ? f.secr.map((p: P, i: number) => <Mem key={i} p={p} />) : <span className="mute">Aucun</span>}</div></LSec>
              <LSec label="Personne filtrée"><div className="lmems">{f.boss.map((p: P, i: number) => <Mem key={i} p={p} />)}</div></LSec>
            </div></>) })}
      </>);

    // ===== Standard =====
    case 'sb':
      return (<>{head}<Soft err={d.err} />
        {lp(d.boards, { id: (b: any) => String(b.uuid), empty: 'Pas de standard chez ce client.',
          row: (b: any) => ({ icon: <Headphones size={17} />, title: b.name, sub: `${b.ops.length} opératrice${b.ops.length > 1 ? 's' : ''}${b.wait ? ` · ${b.wait} en attente` : ''}`, subTone: b.wait ? 'acc' : undefined, mono: b.num, dot: b.wait ? 'ring' : 'ok' }),
          panel: (b: any) => (<>
            <LHead big={<span className="lic big"><Headphones size={21} /></span>} kind={b.num ? `Standard · ${b.num}` : 'Standard'} title={b.name} state={edit(b.uuid, b.name)} />
            <div className="lbody">
              <LSec wide><Kpis rows={[['En attente', b.wait === null ? '-' : String(b.wait)], ['En garde', b.held === null || b.held === undefined ? '-' : String(b.held)], ['Opératrices', String(b.ops.length)]]} /></LSec>
              <LSec wide label="Opératrices"><div className="lmems">{b.ops.length ? b.ops.map((p: P, i: number) => <Mem key={i} p={p} />) : <span className="mute">Aucune opératrice</span>}</div></LSec>
            </div></>) })}
      </>);

    // ===== Interception =====
    case 'pick':
      return (<>{head}<Soft err={d.err} />
        {lp(d.pickups, { id: (g: any) => String(g.id), empty: 'Aucun groupe d’interception chez ce client.',
          row: (g: any) => ({ icon: <PhoneCall size={17} />, title: g.name, sub: g.auto ? 'Automatique · tout le monde' : `${g.who.length} peuvent intercepter ${g.targets.length} poste${g.targets.length > 1 ? 's' : ''}`, mono: d.code, dot: 'ok' }),
          panel: (g: any) => (<>
            <LHead big={<span className="lic big"><PhoneCall size={21} /></span>} kind={g.auto ? 'Groupe automatique' : `Interception avec ${d.code}`} title={g.name} state={!g.auto && edit(g.id, g.name)} />
            <div className="lbody">
              <LSec label={`Peuvent intercepter avec ${d.code}`}><div className="lmems">{g.auto ? <Everyone n={g.who.length} /> : g.who.length ? g.who.map((p: P, i: number) => <Mem key={i} p={p} />) : <span className="mute">Personne</span>}</div></LSec>
              <LSec label="Postes interceptables"><div className="lmems">{g.auto ? <Everyone n={g.targets.length} /> : g.targets.length ? g.targets.map((p: P, i: number) => <Mem key={i} p={p} />) : <span className="mute">Aucun</span>}</div></LSec>
            </div></>) })}
      </>);

    // ===== Conférences =====
    case 'conf':
      return (<>{head}<Soft err={d.err} />
        {lp(d.rooms, { id: (c: any) => String(c.id), empty: 'Aucune salle de conférence.',
          row: (c: any) => ({ icon: <Video size={17} />, title: c.name, sub: `${c.now.length} en ligne${c.max ? ` sur ${c.max}` : ''} · ${c.pin}`, mono: c.num, dot: c.now.length ? 'call' : 'ok' }),
          panel: (c: any) => (<>
            <LHead big={<span className="lic big"><Video size={21} /></span>} kind={`Salle ${c.num}`} title={c.name} state={edit(c.id, c.name)} />
            <div className="lbody">
              <LSec wide><Kpis rows={[['En ligne', `${c.now.length}${c.max ? ` / ${c.max}` : ''}`], ['Code', c.pin], ['Numéro', c.num]]} /></LSec>
              <LSec wide label="Dans la salle"><div className="room">{c.now.map((u: any, i: number) => <span key={i} className={`av ${hueOf(u.who)} live`} title={u.who}>{iniOf(u.who)}</span>)}{c.now.length === 0 && <span className="mute rm">Personne pour l’instant</span>}</div></LSec>
            </div></>) })}
      </>);

    // ===== Parking =====
    case 'park':
      return (<>{head}<Soft err={d.err} />
        {lp(d.lots, { id: (l: any) => String(l.id), empty: 'Pas de parking d’appels chez ce client.',
          row: (l: any) => { const n = l.slots.filter((x: any) => x.busy).length; return { icon: <Car size={17} />, title: l.name, sub: `${n} place${n > 1 ? 's' : ''} occupée${n > 1 ? 's' : ''} sur ${l.slots.length}`, subTone: n ? 'acc' : undefined, mono: l.num, dot: n ? 'ring' : 'ok' }; },
          panel: (l: any) => (<>
            <LHead big={<span className="lic big"><Car size={21} /></span>} kind={`Parking${l.num ? ` ${l.num}` : ''}${l.timeout ? ` · revient après ${l.timeout} s` : ''}`} title={l.name} state={edit(l.id, l.name)} />
            <div className="lbody"><LSec wide label="Places"><div className="lots stg">{l.slots.map((p: any) => (
              <div className={`lot ${p.busy ? 'busy' : ''}`} key={p.n}><span className="mono ln2">{p.n}</span>
                {p.busy && <span className="car"><Car size={16} /><span className="mono">{p.caller}</span><small>{p.by ? `Garé par ${p.by}` : 'Garé'}{p.since && <> · <b className="mono">{p.since}</b></>}</small></span>}</div>))}</div></LSec></div></>) })}
      </>);

    // ===== Interphone =====
    case 'page':
      return (<>{head}
        {lp(d.pagings, { id: (x: any) => String(x.id), empty: 'Aucun interphone chez ce client.',
          row: (x: any) => ({ icon: <Megaphone size={17} />, title: x.name, sub: `${x.to.length} haut-parleur${x.to.length > 1 ? 's' : ''}${x.enabled ? '' : ' · désactivé'}`, mono: x.num, dot: x.enabled ? 'ok' : 'off' }),
          panel: (x: any) => (<>
            <LHead big={<span className="lic big"><Megaphone size={21} /></span>} kind={`Interphone ${x.num} · ${x.duplex ? 'les postes peuvent répondre' : 'annonce seule'}`} title={x.name} state={edit(x.id, x.name)} />
            <div className="lbody">
              <LSec label="Annonce depuis"><div className="lmems">{x.from.length ? x.from.map((u: P, i: number) => <Mem key={i} p={u} />) : <span className="mute">Tous les postes</span>}</div></LSec>
              <LSec label="Haut-parleurs"><div className="lmems">{x.to.map((u: P, i: number) => <Mem key={i} p={u} />)}</div></LSec>
            </div></>) })}
      </>);

    // ===== Annuaire =====
    case 'dir':
      return (<>{head}<Soft err={d.err} />
        <div className="pk2"><div className="col2"><span className="bl">Sources</span><div className="stg cstack">{d.sources.map((s: any, i: number) => (
          <span className={`node ${s.t}`} key={i}><span className="ni">{s.t === 't-user' ? <Users size={16} /> : <BookUser size={16} />}</span><span className="nt"><b>{s.n}</b><small>{s.c === null ? 'Contacts' : `${s.c} contact${s.c > 1 ? 's' : ''}`}</small></span></span>))}</div></div>
          <div className="mid2"><span className="hw long" /></div>
          <div className="col2"><span className="bl">Sur les postes</span><div className="node t-call"><span className="ni"><BookUser size={16} /></span><span className="nt"><span className="pk">Recherche par nom</span><b>Annuaire du poste</b><small>Touche Annuaire des téléphones</small></span></div></div></div>
      </>);

    // ===== Fax =====
    case 'fax': {
      const fxForm = fx && (
        <div className="hbe fxe" key="fxe">
          <b>{fx.id ? `Fax ${fx.num}` : 'Nouveau numéro de fax'}</b>
          {!fx.id && <label className="hti"><span>Numéro</span><input className="in mono" style={{ width: 170 }} value={fx.num} onChange={(e) => setFx({ ...fx, num: e.target.value })} placeholder="02 41 00 00 00" autoFocus /></label>}
          <label className="hti"><span>Envoyé à</span><input className="in" type="email" style={{ width: 240 }} value={fx.email} onChange={(e) => setFx({ ...fx, email: e.target.value })} placeholder="fax@exemple.fr" autoFocus={!!fx.id} /></label>
          <span className="ract">
            <button className="btn pri" disabled={!!busy || !fx.email.trim() || (!fx.id && !fx.num.trim())} onClick={() => run('fax', fx.id ? 'Fax enregistré' : 'Fax créé', async () => { await api(`/clients/${id}/features/fax${fx.id ? `/${fx.id}` : ''}`, { method: fx.id ? 'PUT' : 'POST', body: fx.id ? { email: fx.email } : { num: fx.num, email: fx.email } }); setFx(null); return { ok: true }; })}>{fx.id ? 'Enregistrer' : 'Créer'}</button>
            {fx.id && <button className="btn ghost" disabled={!!busy} onClick={() => { if (fxDel !== fx.id) { setFxDel(fx.id); return; } run('fax', 'Fax supprimé', async () => { await api(`/clients/${id}/features/fax/${fx.id}`, { method: 'DELETE' }); setFx(null); setFxDel(null); return { ok: true }; }); }}>{fxDel === fx.id ? 'Confirmer la suppression' : 'Supprimer'}</button>}
            <button className="ib" onClick={() => { setFx(null); setFxDel(null); }} aria-label="Fermer"><X size={14} /></button></span>
        </div>);
      return (<>{head}
        {lp(d.lines, { id: (f: any) => String(f.id ?? f.num), empty: 'Aucun numéro ne reçoit de fax chez ce client.',
          create: fx && !fx.id ? { title: 'Nouveau numéro de fax', node: <div className="lbody"><LSec wide>{fxForm}</LSec></div> } : null,
          row: (f: any) => ({ icon: <FileText size={17} />, title: <span className="mono">{f.num}</span>, sub: `Fax vers PDF → ${f.to}`, dot: 'ok' }),
          panel: (f: any) => (<>
            <LHead big={<span className="lic big"><FileText size={21} /></span>} kind="Numéro de fax" title={<span className="mono">{f.num}</span>}
              state={f.id && <button className="btn sm2" onClick={() => { setFxDel(null); setFx({ id: String(f.id), num: f.num, email: f.to }); }} aria-label={`Modifier le fax ${f.num}`}><Pencil size={14} />Modifier</button>} />
            <div className="lbody">
              {fx && fx.id === String(f.id) ? <LSec wide>{fxForm}</LSec>
                : <LSec wide label="Parcours d’un fax"><Steps steps={[{ t: '0 s', l: f.num, s: 'reçoit le fax' }, { t: '', l: 'Fax vers PDF', s: 'converti' }, { t: '', l: f.to, s: 'reçoit le PDF', end: true }]} /></LSec>}
            </div></>) })}
      </>);
    }

    // ===== Codes de service =====
    case 'codes':
      return (<>{head}
        {lp(d.codes, { id: (c: any) => String(c.c), empty: 'Aucun code de service actif.',
          row: (c: any) => ({ icon: <Hash size={17} />, title: c.l, mono: c.c, dot: 'ok' }),
          panel: (c: any) => (<>
            <LHead big={<span className="lic big"><Hash size={21} /></span>} kind="Code de service" title={<span className="mono">{c.c}</span>} state={<span className="st"><span className="dot ok" />Actif</span>} />
            <div className="lbody"><LSec wide label="Sur un poste"><Steps steps={[{ t: '1', l: `Composer ${c.c}`, s: '' }, { t: '2', l: c.l, s: '', end: true }]} /></LSec></div></>) })}
      </>);

    // ===== En direct =====
    case 'live':
      return (<>{head}<Soft err={d.err} />
        {lp(d.calls, { id: (c: any) => String(c.id), empty: 'Aucun appel en cours.',
          row: (c: any) => ({ icon: c.dir === 'Sortant' ? <ArrowUpRight size={17} /> : <ArrowDownLeft size={17} />, title: `${c.a} → ${c.to}`, sub: `${c.dir}${c.ringing ? ', sonne' : ''}`, subTone: c.ringing ? 'acc' : undefined, mono: c.d, dot: c.ringing ? 'ring' : 'call' }),
          panel: (c: any) => (<>
            <LHead big={<span className="lic big">{c.dir === 'Sortant' ? <ArrowUpRight size={21} /> : <ArrowDownLeft size={21} />}</span>} kind={`Appel ${c.dir.toLowerCase()}`} title={`${c.a} → ${c.to}`} state={<span className="st"><span className={`dot ${c.ringing ? 'ring' : 'call'}`} />{c.ringing ? 'Sonne' : 'En cours'}</span>} />
            <div className="lbody">
              <LSec wide><Kpis rows={[['Durée', c.d], ['Sens', c.dir], ['État', c.ringing ? 'Sonne' : 'Décroché']]} /></LSec>
              <LSec wide label="Parcours"><Steps steps={[{ t: '', l: c.a, s: 'appelle' }, { t: c.d, l: c.to, s: c.ringing ? 'sonne' : 'en ligne', end: true }]} /></LSec>
            </div></>) })}
      </>);

    // ===== Journal d'appels =====
    case 'cdr':
      return (<>{head}<Soft err={d.err} />
        {lp(d.calls, { id: (c: any) => String(c.id), empty: 'Aucun appel dans le journal.',
          row: (c: any) => ({ icon: c.miss ? <PhoneMissed size={17} /> : c.dir === 'out' ? <ArrowUpRight size={17} /> : <ArrowDownLeft size={17} />, title: <span className="mono">{c.num}</span>, sub: `${c.lbl}${c.who ? ` · ${c.who}` : ''} ${c.ext || ''}`, subTone: c.miss ? 'warn' : undefined, mono: c.t, dot: c.miss ? 'warn' : 'ok' }),
          panel: (c: any) => (<>
            <LHead big={<span className="lic big">{c.miss ? <PhoneMissed size={21} /> : c.dir === 'out' ? <ArrowUpRight size={21} /> : <ArrowDownLeft size={21} />}</span>} kind={`${c.t} · ${c.lbl}`} title={<span className="mono">{c.num}</span>} state={<span className="st"><span className={`dot ${c.miss ? 'warn' : 'ok'}`} />{c.miss ? 'Sans réponse' : 'Décroché'}</span>} />
            <div className="lbody">
              <LSec wide><Kpis rows={[['Heure', c.t], ['Durée', c.dur], ['Qui', c.who ? `${c.who} ${c.ext || ''}` : '-']]} /></LSec>
              <LSec wide label="Parcours de l’appel"><Steps steps={[{ t: c.t, l: c.num, s: c.dir === 'out' ? 'appelé' : 'appelle' }, { t: c.dur, l: c.who || c.lbl, s: c.miss ? 'n’a pas répondu' : 'a répondu', end: true }]} /></LSec>
            </div></>) })}
      </>);

    // ===== Enregistrements =====
    case 'rec':
      return (<>{head}<Soft err={d.err} />
        <div className="recg"><div className={`node t-svc annN ${d.announce ? '' : 'need'}`}><span className="ni"><Megaphone size={16} /></span>
          <span className="nt"><span className="pk">Message d’information<Help align="start" size={13} label="À propos du message d’information" text="Joué à l’appelant avant chaque enregistrement. Il faut le choisir avant d’activer l’enregistrement." /></span><b>{d.announce ?? 'Aucun message chargé'}</b>
            <select className="in" value="" onChange={(e) => e.target.value && run('ann', 'Message d’information enregistré', () => api(`${base}/rec/announce`, { method: 'PUT', body: { sound: e.target.value } }))} aria-label="Choisir le message d’information">
              <option value="">{d.sounds.length ? 'Choisir une annonce' : 'Ajoute d’abord une annonce dans Musiques et annonces'}</option>{d.sounds.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></span></div>
        {d.rules.map((r: any) => (
          <button key={r.k} className={`node t-svc permN okN ${r.st === 'on' ? 'on' : r.st}`} disabled={busy === r.k || (!d.announce && r.st === 'off')} aria-pressed={r.st === 'on'}
            onClick={() => run(r.k, r.st === 'on' ? 'Enregistrement coupé' : 'Enregistrement activé', () => api(`${base}/rec/rules/${r.k}`, { method: 'PUT', body: { enabled: r.st !== 'on' } }))}>
            <span className="ni"><Mic size={15} /></span><span className="nt"><b>{r.l}</b>{!d.announce && r.st === 'off' && <small>Choisis d’abord le message d’information</small>}</span><span className="sw3"><i /></span><span className="pt">{r.st === 'on' ? 'Enregistrés' : r.st === 'part' ? 'Pour certains' : 'Non enregistrés'}</span></button>))}</div>
        {lp(d.list, { id: (x: any) => String(x.id), empty: 'Aucun appel enregistré.',
          row: (x: any) => ({ who: x.who || x.num, title: x.who || x.num, sub: `${x.num} · ${x.dur}`, mono: x.t }),
          panel: (x: any) => { const k = `${x.id}/${x.recs[0]}`; return (<>
            <LHead big={<span className={`av big ${hueOf(x.who || x.num)}`}>{iniOf(x.who || x.num)}</span>} kind={`Enregistrement · ${x.t}`} title={x.who || x.num} />
            <div className="lbody"><LSec wide label="Écouter">
              <button className={`node t-svc sndN laud ${play === k ? 'play' : ''}`} onClick={() => listen(x.id, x.recs[0])} aria-label={play === k ? 'Arrêter' : `Écouter l’appel de ${x.num}`}>
                <span className="ni">{play === k ? <Pause size={15} /> : <Play size={15} />}</span><span className="nt"><b className="mono">{x.num}</b><small>{x.dur}</small></span><span className="eq"><i /><i /><i /><i /><i /></span></button>
            </LSec></div></>); } })}
      </>);

    // ===== Rapports =====
    case 'stats':
      return (<>{head}<Soft err={d.err} />
        <div className="qstats"><span><b className="num">{d.total}</b> appels aujourd’hui</span><span><b className="num">{d.rate}</b> des entrants décrochés</span><span><b className="num">{d.missed}</b> manqués</span><span><b className="num">{d.avg}</b> de durée moyenne</span></div>
        <div className="chart">{d.bars.map((b: any) => <div className={`bc ${b.cls}`} key={b.h}><span className="bv mono">{b.n}</span><span className="bt"><i style={{ height: `${b.pct}%` }} /></span><span className="bh">{b.h}</span></div>)}</div>
        <h3 aria-level={2} className="sub3">Qui décroche le plus</h3>
        {d.top.length === 0 ? <Empty>Pas encore d’appel décroché aujourd’hui.</Empty> : <div className="pairs stg">{d.top.map((t: any) => <div className="tp2" key={t.who}><Av who={t.who} /><b>{t.who}</b><span className="dbar"><i style={{ width: `${t.pct}%` }} /></span><span className="mono">{t.n}</span></div>)}</div>}
      </>);

    // ===== Droits d'appel =====
    case 'perm':
      return (<>{head}
        {lp(d.rules, { id: (r: any) => String(r.id), empty: 'Aucun droit d’appel défini.',
          row: (r: any) => ({ icon: <Shield size={17} />, title: r.name, sub: `${r.mode} ${r.m} · ${r.who}`, dot: r.on ? 'ok' : 'off' }),
          panel: (r: any) => (<>
            <LHead big={<span className="lic big"><Shield size={21} /></span>} kind="Droit d’appel" title={r.name} state={edit(r.id, r.name)} />
            <div className="lbody">
              <LSec wide><button className={`node t-sec permN ${r.on ? 'on' : ''}`} aria-pressed={r.on} disabled={busy === `p${r.id}`}
                onClick={() => run(`p${r.id}`, r.on ? `${r.name} désactivé` : `${r.name} activé`, () => api(`${base}/perm/${r.id}`, { method: 'PUT', body: { enabled: !r.on } }))}>
                <span className="ni"><Shield size={16} /></span><span className="nt"><b>{r.name}</b><small>{r.mode} <span className="mono">{r.m}</span></small></span><span className="sw3"><i /></span><span className="pt">{r.on ? 'Actif' : 'Inactif'}</span></button></LSec>
              <LSec wide><dl className="lkv"><dt>Règle</dt><dd>{r.mode} <span className="mono">{r.m}</span></dd><dt>Pour</dt><dd>{r.who}</dd></dl></LSec>
            </div></>) })}
      </>);

    // ===== Liste noire =====
    case 'block':
      return (<>{head}<Soft err={d.err} />
        {lp(d.numbers, { id: (b: any) => String(b.n), empty: 'Aucun numéro bloqué.',
          row: (b: any) => ({ icon: <Ban size={17} />, title: <span className="mono">{b.n}</span>, sub: b.l, dot: 'bad' }),
          panel: (b: any) => (<>
            <LHead big={<span className="lic big"><Ban size={21} /></span>} kind="Liste noire" title={<span className="mono">{b.n}</span>}
              state={<Help align="end" size={14} label="Pourquoi la liste est en lecture seule" text="Dans Wazo, chaque utilisateur tient sa liste noire depuis son application. Telora peut la lire, pas la modifier." />} />
            <div className="lbody"><LSec wide label="Parcours d’un appel"><Steps steps={[{ t: '0 s', l: b.n, s: 'appelle' }, { t: '0 s', l: 'Liste noire', s: `refusé${b.l ? ` (${b.l})` : ''}`, end: true }]} /></LSec></div></>) })}
      </>);

    // ===== Alertes =====
    case 'alerts':
      return (<>{head}<Soft err={d.err} />
        {lp(d.rules, { id: (r: any) => String(r.k), empty: 'Aucune alerte.',
          row: (r: any) => ({ icon: <ShieldAlert size={17} />, title: r.l, sub: r.on ? 'Surveillé' : 'Ignoré', dot: r.on ? 'ok' : 'off' }),
          panel: (r: any) => (<>
            <LHead big={<span className="lic big"><ShieldAlert size={21} /></span>} kind="Alerte" title={r.l} />
            <div className="lbody">
              <LSec wide><button className={`node t-call permN alN ${r.on ? 'on' : ''}`} aria-pressed={r.on} disabled={busy === r.k}
                onClick={() => run(r.k, r.on ? 'Alerte désactivée' : 'Alerte activée', () => api(`${base}/alerts/${r.k}`, { method: 'PUT', body: { enabled: !r.on } }))}>
                <span className="ni"><ShieldAlert size={15} /></span><span className="nt"><b>{r.l}</b></span><span className="sw3"><i /></span><span className="pt">{r.on ? 'Surveillé' : 'Ignoré'}</span></button></LSec>
              <LSec wide label="Appels suspects détectés">{d.recent.length === 0 ? <Empty>Rien de suspect sur les 7 derniers jours.</Empty> : <div className="tl stg">{d.recent.map((a: any, i: number) => (
                <div className="tle" key={i}><span className="ni" style={{ ['--tc' as any]: 'var(--warn)' }}><ShieldAlert size={15} /></span><div><b>{a.l}</b><small><span className="mono">{a.t}</span>{a.who ? ` · depuis ${a.who}` : ''}</small></div></div>))}</div>}</LSec>
            </div></>) })}
      </>);
  } return null; })();
  return <>{view}</>;
}

export const OPS_TABS = ['prov', 'keys', 'pres', 'filt', 'sb', 'pick', 'conf', 'park', 'page', 'dir', 'fax', 'codes', 'live', 'cdr', 'rec', 'stats', 'perm', 'block', 'alerts'];
