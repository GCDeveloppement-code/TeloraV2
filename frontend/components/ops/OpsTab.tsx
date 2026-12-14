'use client';
// Écrans d'exploitation d'un client (postes à attribuer, touches, présence,
// lignes, filtrage, standard, interception, services, activité, sécurité,
// raccordement). Même gabarit que la maquette Version Phénix, données lues en
// direct dans Wazo par /clients/:id/ops/:écran.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft, ArrowUpRight, Ban, BookUser, Car, Cpu, FileText, Filter, Hash, Headphones, Loader2, Mail, Megaphone, Mic, Network,
  Pause, Pencil, PhoneCall, PhoneIncoming, PhoneMissed, Play, Plus, RefreshCw, Route, Shield, ShieldAlert, Sparkles, UserRound, Users, Video, Wifi, X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { hueOf, iniOf } from '@/components/services/engine';
import { Keys } from './Keys';
import { Presence } from './Presence';
import { Help } from '@/components/Help';
import { FEATURE_ADD, FEATURE_TAB, FeatureEditor, type FKind } from './FeatureEditor';

type P = { uuid: string | null; who: string; ext: string; st: string };
const LIVE = ['live', 'sb', 'park', 'conf'];

function Av({ who, cls = '' }: { who: string; cls?: string }) { return <span className={`av ${hueOf(who)} ${cls}`}>{iniOf(who)}</span>; }
function Rule({ children }: { children: React.ReactNode }) { return <p className="rule"><Sparkles size={14} />{children}</p>; }
function Soft({ err }: { err?: string | null }) { return err ? <p className="hint warn2" role="status">{err}</p> : null; }
function Empty({ children }: { children: React.ReactNode }) { return <p className="mute empty2">{children}</p>; }
function Person({ p, pk }: { p: P; pk?: string }) {
  return <span className="node t-user"><Av who={p.who} /><span className="nt">{pk && <span className="pk">{pk}</span>}<b>{p.who}</b>{p.ext && <small className="mono">{p.ext}</small>}</span>{p.st !== 'none' && <span className={`dot ${p.st}`} />}</span>;
}

export function OpsTab({ tab, id, isGc, say, onPoste }: { tab: string; id: string; isGc: boolean; say: (t: string) => void; onPoste: (ext: string) => void }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [play, setPlay] = useState<string | null>(null);
  const [asg, setAsg] = useState<Record<string, string>>({});
  const [ed, setEd] = useState<{ kind: FKind; fid: string | null } | null>(null);
  const [fx, setFx] = useState<{ id: string | null; num: string; email: string } | null>(null);
  const [fxDel, setFxDel] = useState<string | null>(null);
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
  useEffect(() => { setEd(null); setFx(null); }, [tab]);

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

  const head = (
    <div className="opsbar">
      {LIVE.includes(tab) ? <span className="livep"><i />En direct</span> : <span />}
      <span className="oright">
        <button className="btn ghost sm2" onClick={() => load(true)} aria-label="Relire dans Wazo"><RefreshCw size={14} />Relire</button>
        {tab === 'fax' && <button className="btn pri sm2 addb" onClick={() => { setFxDel(null); setFx({ id: null, num: '', email: '' }); }}><Plus size={14} />Nouveau fax</button>}
        {FEATURE_TAB[tab] && <button className="btn pri sm2 addb" onClick={() => setEd({ kind: FEATURE_TAB[tab], fid: null })}><Plus size={14} />{FEATURE_ADD[FEATURE_TAB[tab]]}</button>}
      </span>
    </div>
  );
  // Bouton « Modifier » d'un élément, et fiche d'édition ouverte.
  const edit = (fid: string | number, name: string) => FEATURE_TAB[tab] && <button className="ib fedit" onClick={() => setEd({ kind: FEATURE_TAB[tab], fid: String(fid) })} aria-label={`Modifier ${name}`}><Pencil size={15} /></button>;
  const edEl = ed && <FeatureEditor id={id} kind={ed.kind} fid={ed.fid} onClose={() => setEd(null)} onDone={() => load(true)} say={say} />;
  if (tab === 'keys') return <Keys id={id} say={say} />;
  if (tab === 'pres') return <Presence id={id} say={say} />;
  if (err) return <>{head}<p className="err">{err}</p>{edEl}</>;
  if (!d) return <>{head}{edEl}<p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture dans Wazo…</p></>;

  const view = (() => { switch (tab) {
    // ===== À attribuer =====
    case 'prov': {
      const steps = ['Le poste est branché', 'Il demande sa configuration', 'On l’attribue à une ligne', 'Wazo lui envoie ses réglages', 'Il s’enregistre'];
      return (<>{head}
        <Soft err={d.netErr} />
        <h3 className="sub3">Détectés, en attente d’attribution</h3>
        {d.detected.length === 0 ? <Empty>Aucun poste en attente.</Empty> : (
          <div className="pairs stg">{d.detected.map((x: any) => (
            <div className="hrow" key={x.id}>
              <span className="node t-ext"><span className="ni"><Cpu size={16} /></span><span className="nt"><span className="pk">{x.src === 'reseau' ? 'Détecté sur le réseau' : 'Chez ce client'}</span><b className="mono">{x.mac}</b><small>{x.model} · {x.ip}</small></span></span>
              <span className="hw" />
              <span className="node t-user asg"><span className="ni"><UserRound size={16} /></span><span className="nt"><span className="pk">Attribuer à</span>
                <select className="in" value={asg[x.id] ?? ''} onChange={(e) => setAsg({ ...asg, [x.id]: e.target.value })} aria-label={`Ligne pour le poste ${x.mac}`}>
                  <option value="">Choisir une ligne libre</option>{d.free.map((l: any) => <option key={l.lineId} value={l.lineId}>{l.ext} · {l.who}</option>)}
                </select></span>
                <button className="btn pri sm2" disabled={!asg[x.id] || !!busy} onClick={() => run('asg', `Poste ${x.mac} attribué`, () => api(`${base}/prov/assign`, { method: 'POST', body: { deviceId: x.id, lineId: Number(asg[x.id]) } }))}>{busy === 'asg' ? <Loader2 size={14} className="spin" /> : 'Attribuer'}</button>
              </span>
            </div>))}</div>)}
        {d.free.length === 0 && d.detected.length > 0 && <p className="hint">Aucune ligne libre : crée d’abord un utilisateur.</p>}
        {d.running.length > 0 && (<><h3 className="sub3">En cours de mise en service</h3><div className="pairs">{d.running.map((r: any) => (
          <div className="prun" key={r.id}><span className="ni"><Wifi size={16} /></span><span className="nt"><b>{r.who}</b><small className="mono">{r.mac} · {r.model}</small></span>
            <span className="dots">{[0, 1, 2, 3, 4].map((i) => <i key={i} className={i < r.step ? 'ok' : i === r.step ? 'cur' : ''} />)}</span><span className="stp">{r.waiting ? 'Le poste ne s’est pas encore présenté au serveur' : steps[r.step]}</span></div>))}</div>
          {d.running.some((r: any) => r.waiting) && <p className="hint">Un poste préparé attend son premier contact. Vérifie l’adresse de provisioning dans le poste (ou l’option DHCP 66) : elle doit être le lien ci-dessus, avec la clé du client et le « / » final.</p>}</>)}
      </>);
    }


    // ===== Lignes SIP =====
    case 'lines':
      return (<>{head}
        {d.lines.length === 0 ? <Empty>Aucune ligne pour ce client.</Empty> : <div className="pairs stg">{d.lines.map((l: any) => (
          <div className="hrow" key={l.lineId}>
            <span className="node t-user uN"><Av who={l.who} /><span className="nt"><b>{l.who}</b><small>Utilisateur</small></span></span><span className="hw" />
            <span className="node t-route"><span className="ni"><Network size={16} /></span><span className="nt"><span className="pk">Ligne SIP · {l.sip}</span><b className="mono">{l.ext}</b><small>Contexte {l.ctx} · {l.codec}</small></span></span><span className="hw" />
            <button className={`node t-call pN ${l.st}`} onClick={() => onPoste(l.ext)} disabled={l.st === 'none'}><span className={`dot ${l.st}`} /><small>{l.model}</small></button>
          </div>))}</div>}
      </>);

    // ===== Filtrage d'appels =====
    case 'filt':
      return (<>{head}
        <h3 className="sub3 hlph" style={{ marginTop: 0 }}>Filtrage d’appels<Help align="start" label="Qu’est-ce que le filtrage d’appels"
          text="Les appels destinés à une personne sonnent d’abord chez ses assistants, qui décident de les lui passer. La personne peut activer ou couper le filtrage depuis une touche de son poste." /></h3>
        {d.filters.length === 0 ? <Empty>Aucun filtrage d’appels chez ce client.</Empty> : <div className="gcols stg">{d.filters.map((f: any) => (
          <div className="flow fw" key={f.id}>{edit(f.id, f.name)}
            <div className="node t-call"><span className="ni"><PhoneIncoming size={17} /></span><span className="nt"><span className="pk">Un appel pour</span><b>{f.boss.map((b: P) => b.who).join(', ') || 'Aucune personne'}</b>{f.boss[0]?.ext && <small>Poste {f.boss[0].ext}</small>}</span></div><span className="vw" />
            <div className={`node t-sec ${f.enabled ? '' : 'off2'}`}><span className="ni"><Filter size={17} /></span><span className="nt"><span className="pk">Filtrage{f.enabled ? '' : ' désactivé'}</span><b>{f.name}</b><small>{f.strategy}</small></span></div>
            <div className="fork">
              <div className="branch"><span className="bl">{f.secr.length > 1 ? 'Assistants' : 'Assistant'}{f.timeout ? `, ${f.timeout} s` : ''}</span><span className="vw" />{f.secr.length ? f.secr.map((p: P, i: number) => <Person key={i} p={p} />) : <span className="mute">Aucun</span>}</div>
              <div className="branch"><span className="bl">Personne filtrée</span><span className="vw" />{f.boss.map((p: P, i: number) => <Person key={i} p={p} />)}</div>
            </div>
          </div>))}</div>}
      </>);

    // ===== Standard =====
    case 'sb':
      return (<>{head}<Soft err={d.err} />
        {d.boards.length === 0 ? <Empty>Pas de standard chez ce client.</Empty> : <div className="gcols stg">{d.boards.map((b: any) => (
          <div className="flow fw" key={b.uuid}>{edit(b.uuid, b.name)}
            {b.num && <><div className="node t-call"><span className="ni"><Hash size={17} /></span><span className="nt"><span className="pk">Numéro du standard</span><b className="mono">{b.num}</b></span></div><span className="vw" /></>}
            <div className="node t-route wide"><span className="ni"><Headphones size={17} /></span><span className="nt"><span className="pk">Standard</span><b>{b.name}</b>
              <small>{b.wait === null ? 'Attente non disponible' : <><b className="num">{b.wait}</b> en attente · <b className="num">{b.held}</b> en garde</>}</small></span></div>
            <div className="fork">{b.ops.length === 0 ? <div className="branch"><span className="vw" /><span className="mute">Aucune opératrice</span></div> : b.ops.map((p: P, i: number) => <div className="branch" key={i}><span className="vw" /><Person p={p} pk="Opératrice" /></div>)}</div>
          </div>))}</div>}
      </>);

    // ===== Interception =====
    case 'pick':
      return (<>{head}
        {d.pickups.length === 0 ? <Empty>Aucun groupe d’interception chez ce client.</Empty> : d.pickups.map((g: any) => (
          <div className="pk2 fw" key={g.id} style={{ marginBottom: 28 }}>{edit(g.id, g.name)}
            <div className="col2"><span className="bl">Peuvent intercepter avec {d.code}</span><div className="stg cstack">{g.who.length ? g.who.map((p: P, i: number) => <Person key={i} p={p} />) : <span className="mute">Personne</span>}</div></div>
            <div className="mid2"><span className="hw long" /><span className="node t-route"><span className="ni"><PhoneCall size={16} /></span><span className="nt"><b>{g.name}</b><small>Code {d.code}</small></span></span><span className="hw long" /></div>
            <div className="col2"><span className="bl">Postes interceptables</span><div className="stg cstack">{g.targets.length ? g.targets.map((p: P, i: number) => <Person key={i} p={p} />) : <span className="mute">Aucun</span>}</div></div>
          </div>))}
      </>);

    // ===== Conférences =====
    case 'conf':
      return (<>{head}<Soft err={d.err} />
        {d.rooms.length === 0 ? <Empty>Aucune salle de conférence.</Empty> : <div className="gcols stg">{d.rooms.map((c: any) => (
          <div className="flow fw" key={c.id}>{edit(c.id, c.name)}
            <div className="node t-svc"><span className="ni"><Video size={17} /></span><span className="nt"><span className="pk">Salle {c.num}</span><b>{c.name}</b><small>{c.pin} · {c.now.length} en ligne{c.max ? ` sur ${c.max}` : ''}</small></span></div><span className="vw" />
            <div className="room">{c.now.map((u: any, i: number) => <span key={i} className={`av ${hueOf(u.who)} live`} title={u.who}>{iniOf(u.who)}</span>)}{c.now.length === 0 && <span className="mute rm">Personne pour l’instant</span>}</div>
          </div>))}</div>}
      </>);

    // ===== Parking =====
    case 'park':
      return (<>{head}<Soft err={d.err} />
        {d.lots.length === 0 ? <Empty>Pas de parking d’appels chez ce client.</Empty> : d.lots.map((l: any) => (
          <div className="fw" key={l.id} style={{ marginBottom: 26 }}>{edit(l.id, l.name)}<h3 className="sub3">{l.name}{l.num ? ` · ${l.num}` : ''}{l.timeout ? ` · revient après ${l.timeout} s` : ''}</h3>
            <div className="lots stg">{l.slots.map((p: any) => (
              <div className={`lot ${p.busy ? 'busy' : ''}`} key={p.n}><span className="mono ln2">{p.n}</span>
                {p.busy && <span className="car"><Car size={16} /><span className="mono">{p.caller}</span><small>{p.by ? `Garé par ${p.by}` : 'Garé'}{p.since && <> · <b className="mono">{p.since}</b></>}</small></span>}</div>))}</div></div>))}
      </>);

    // ===== Interphone =====
    case 'page':
      return (<>{head}
        {d.pagings.length === 0 ? <Empty>Aucun interphone chez ce client.</Empty> : <div className="gcols stg">{d.pagings.map((p: any) => (
          <div className="flow fw" key={p.id}>{edit(p.id, p.name)}
            <div className="node t-user"><span className="ni"><Mic size={17} /></span><span className="nt"><span className="pk">Annonce depuis</span><b>{p.from.map((u: P) => u.who).join(', ') || 'Tous les postes'}</b><small>Numéro {p.num}</small></span></div><span className="vw" />
            <div className="node t-svc"><span className="ni"><Megaphone size={17} /></span><span className="nt"><span className="pk">Interphone{p.enabled ? '' : ' désactivé'}</span><b>{p.name}</b><small>{p.duplex ? 'Les postes peuvent répondre' : 'Haut-parleur des postes, sans décrocher'}</small></span></div>
            <div className="fork">{p.to.map((u: P, i: number) => <div className="branch" key={i}><span className="vw" /><span className="node t-user wave"><span className="ni"><Megaphone size={15} /></span><span className="nt"><b>{u.who}</b><small className="mono">{u.ext}</small></span></span></div>)}</div>
          </div>))}</div>}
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
      return (<>{head}{fxForm}
        {d.lines.length === 0 ? <Empty>Aucun numéro ne reçoit de fax chez ce client.</Empty> : d.lines.map((f: any, i: number) => (
          <div className="hrow fw" key={f.id ?? i} style={{ marginBottom: 14 }}>
            <div className="node t-call"><span className="ni"><PhoneIncoming size={17} /></span><span className="nt"><span className="pk">Numéro de fax</span><b className="mono">{f.num}</b></span></div><span className="hw" />
            <div className="node t-svc"><span className="ni"><FileText size={17} /></span><span className="nt"><span className="pk">Conversion</span><b>Fax vers PDF</b></span></div><span className="hw" />
            <div className="node t-user"><span className="ni"><Mail size={17} /></span><span className="nt"><span className="pk">Envoyé à</span><b>{f.to}</b></span></div>
            {f.id && <button className="ib fedit" onClick={() => { setFxDel(null); setFx({ id: String(f.id), num: f.num, email: f.to }); }} aria-label={`Modifier le fax ${f.num}`}><Pencil size={15} /></button>}
          </div>))}
      </>);
    }

    // ===== Codes de service =====
    case 'codes':
      return (<>{head}{d.codes.length === 0 ? <Empty>Aucun code de service actif.</Empty> : <div className="codes stg">{d.codes.map((c: any, i: number) => <span className="node t-ext code" key={i}><b className="mono">{c.c}</b><small>{c.l}</small></span>)}</div>}</>);

    // ===== En direct =====
    case 'live':
      return (<>{head}<Soft err={d.err} />
        {d.calls.length === 0 ? <Empty>Aucun appel en cours.</Empty> : <div className="pairs stg">{d.calls.map((c: any) => (
          <div className={`lv2 ${c.ringing ? 'ring' : ''}`} key={c.id}>
            <span className="node t-call"><span className="ni">{c.dir === 'Sortant' ? <ArrowUpRight size={16} /> : <ArrowDownLeft size={16} />}</span><span className="nt"><span className="pk">{c.dir}{c.ringing ? ', sonne' : ''}</span><b>{c.a}</b></span></span><span className="hw" />
            <span className="node t-user"><Av who={c.to} /><span className="nt"><b>{c.to}</b></span></span><span className="dur mono">{c.d}</span>
          </div>))}</div>}
      </>);

    // ===== Journal d'appels =====
    case 'cdr':
      return (<>{head}<Soft err={d.err} />
        {d.calls.length === 0 ? <Empty>Aucun appel dans le journal.</Empty> : <div className="cdr stg">{d.calls.map((c: any) => (
          <div className={`cr ${c.miss ? 'miss' : c.dir}`} key={c.id}><span className="mono mute">{c.t}</span>
            <span className="ci">{c.miss ? <PhoneMissed size={15} /> : c.dir === 'out' ? <ArrowUpRight size={15} /> : <ArrowDownLeft size={15} />}</span>
            <span className="nt"><b className="mono">{c.num}</b><small>{c.lbl}{c.who ? ` · ${c.who}` : ''} {c.ext}</small></span>
            <span className="dbar"><i style={{ width: `${c.pct}%` }} /></span><span className="mono dd">{c.dur}</span></div>))}</div>}
      </>);

    // ===== Enregistrements =====
    case 'rec':
      return (<>{head}<Soft err={d.err} />
        <div className={`node t-svc annN ${d.announce ? '' : 'need'}`} style={{ maxWidth: 640, marginBottom: 18 }}><span className="ni"><Megaphone size={16} /></span>
          <span className="nt"><span className="pk">Message d’information<Help align="start" size={13} label="À propos du message d’information" text="Joué à l’appelant avant chaque enregistrement. Il faut le choisir avant d’activer l’enregistrement." /></span><b>{d.announce ?? 'Aucun message chargé'}</b>
            <select className="in" value="" onChange={(e) => e.target.value && run('ann', 'Message d’information enregistré', () => api(`${base}/rec/announce`, { method: 'PUT', body: { sound: e.target.value } }))} aria-label="Choisir le message d’information">
              <option value="">{d.sounds.length ? 'Choisir une annonce' : 'Ajoute d’abord une annonce dans Musiques et annonces'}</option>{d.sounds.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></span></div>
        <div className="vgrid stg" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))' }}>{d.rules.map((r: any) => (
          <button key={r.k} className={`node t-svc permN okN ${r.st === 'on' ? 'on' : r.st}`} disabled={busy === r.k || (!d.announce && r.st === 'off')} aria-pressed={r.st === 'on'}
            onClick={() => run(r.k, r.st === 'on' ? 'Enregistrement coupé' : 'Enregistrement activé', () => api(`${base}/rec/rules/${r.k}`, { method: 'PUT', body: { enabled: r.st !== 'on' } }))}>
            <span className="ni"><Mic size={15} /></span><span className="nt"><b>{r.l}</b>{!d.announce && r.st === 'off' && <small>Choisis d’abord le message d’information</small>}</span><span className="sw3"><i /></span><span className="pt">{r.st === 'on' ? 'Enregistrés' : r.st === 'part' ? 'Pour certains' : 'Non enregistrés'}</span></button>))}</div>
        <h3 className="sub3">Derniers enregistrements</h3>
        {d.list.length === 0 ? <Empty>Aucun appel enregistré.</Empty> : <div className="pairs stg">{d.list.map((x: any) => { const k = `${x.id}/${x.recs[0]}`; return (
          <button key={x.id} className={`node t-svc sndN ${play === k ? 'play' : ''}`} onClick={() => listen(x.id, x.recs[0])} aria-label={play === k ? 'Arrêter' : `Écouter l’appel de ${x.num}`}>
            <span className="ni">{play === k ? <Pause size={15} /> : <Play size={15} />}</span><span className="mono mute">{x.t}</span><Av who={x.who || x.num} /><span className="nt"><b>{x.who || x.num}</b><small className="mono">{x.num} · {x.dur}</small></span><span className="eq"><i /><i /><i /><i /><i /></span></button>); })}</div>}
      </>);

    // ===== Rapports =====
    case 'stats':
      return (<>{head}<Soft err={d.err} />
        <div className="qstats"><span><b className="num">{d.total}</b> appels aujourd’hui</span><span><b className="num">{d.rate}</b> des entrants décrochés</span><span><b className="num">{d.missed}</b> manqués</span><span><b className="num">{d.avg}</b> de durée moyenne</span></div>
        <div className="chart">{d.bars.map((b: any) => <div className={`bc ${b.cls}`} key={b.h}><span className="bv mono">{b.n}</span><span className="bt"><i style={{ height: `${b.pct}%` }} /></span><span className="bh">{b.h}</span></div>)}</div>
        <h3 className="sub3">Qui décroche le plus</h3>
        {d.top.length === 0 ? <Empty>Pas encore d’appel décroché aujourd’hui.</Empty> : <div className="pairs stg">{d.top.map((t: any) => <div className="tp2" key={t.who}><Av who={t.who} /><b>{t.who}</b><span className="dbar"><i style={{ width: `${t.pct}%` }} /></span><span className="mono">{t.n}</span></div>)}</div>}
      </>);

    // ===== Droits d'appel =====
    case 'perm':
      return (<>{head}
        {d.rules.length === 0 ? <Empty>Aucun droit d’appel défini.</Empty> : <div className="vgrid stg" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))' }}>{d.rules.map((r: any) => (
          <div className="fw" key={r.id}>{edit(r.id, r.name)}<button className={`node t-sec permN ${r.on ? 'on' : ''}`} aria-pressed={r.on} disabled={busy === `p${r.id}`}
            onClick={() => run(`p${r.id}`, r.on ? `${r.name} désactivé` : `${r.name} activé`, () => api(`${base}/perm/${r.id}`, { method: 'PUT', body: { enabled: !r.on } }))}>
            <span className="ni"><Shield size={16} /></span><span className="nt"><b>{r.name}</b><small>{r.mode} <span className="mono">{r.m}</span> · {r.who}</small></span><span className="sw3"><i /></span><span className="pt">{r.on ? 'Actif' : 'Inactif'}</span></button></div>))}</div>}
      </>);

    // ===== Liste noire =====
    case 'block':
      return (<>{head}<Soft err={d.err} />
        <div className="flow">
          <div className="node t-call"><span className="ni"><PhoneIncoming size={17} /></span><span className="nt"><span className="pk">Un appel entrant</span><b>Avant de sonner</b></span></div><span className="vw" />
          <div className="node t-sec"><span className="ni"><Ban size={17} /></span><span className="nt"><span className="pk">Liste noire<Help align="start" size={13} label="Pourquoi la liste est en lecture seule" text="Dans Wazo, chaque utilisateur tient sa liste noire depuis son application. Telora peut la lire, pas la modifier." /></span><b>{d.numbers.length} numéro{d.numbers.length > 1 ? 's' : ''} bloqué{d.numbers.length > 1 ? 's' : ''}</b></span></div>
          <div className="fork stg">{d.numbers.map((b: any) => <div className="branch" key={b.n}><span className="vw" /><span className="node t-sec"><span className="nt"><b className="mono">{b.n}</b><small>{b.l}</small></span></span></div>)}</div>
        </div>
      </>);

    // ===== Alertes =====
    case 'alerts':
      return (<>{head}<Soft err={d.err} />
        <div className="vgrid stg" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))' }}>{d.rules.map((r: any) => (
          <button key={r.k} className={`node t-call permN alN ${r.on ? 'on' : ''}`} aria-pressed={r.on} disabled={busy === r.k}
            onClick={() => run(r.k, r.on ? 'Alerte désactivée' : 'Alerte activée', () => api(`${base}/alerts/${r.k}`, { method: 'PUT', body: { enabled: !r.on } }))}>
            <span className="ni"><ShieldAlert size={15} /></span><span className="nt"><b>{r.l}</b></span><span className="sw3"><i /></span><span className="pt">{r.on ? 'Surveillé' : 'Ignoré'}</span></button>))}</div>
        <h3 className="sub3">Appels suspects détectés</h3>
        {d.recent.length === 0 ? <Empty>Rien de suspect sur les 7 derniers jours.</Empty> : <div className="tl stg">{d.recent.map((a: any, i: number) => (
          <div className="tle" key={i}><span className="ni" style={{ ['--tc' as any]: 'var(--warn)' }}><ShieldAlert size={15} /></span><div><b>{a.l}</b><small><span className="mono">{a.t}</span>{a.who ? ` · depuis ${a.who}` : ''}</small></div></div>))}</div>}
      </>);
  } return null; })();
  return <>{view}{edEl}</>;
}

export const OPS_TABS = ['prov', 'keys', 'pres', 'lines', 'filt', 'sb', 'pick', 'conf', 'park', 'page', 'dir', 'fax', 'codes', 'live', 'cdr', 'rec', 'stats', 'perm', 'block', 'alerts'];
