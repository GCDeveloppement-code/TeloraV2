'use client';
// Écrans d'exploitation d'un client (postes à attribuer, touches, présence,
// lignes, filtrage, standard, interception, services, activité, sécurité,
// raccordement). Même gabarit que la maquette Version Phénix, données lues en
// direct dans Wazo par /clients/:id/ops/:écran.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft, ArrowUpRight, Ban, BookUser, Car, Cpu, FileText, Filter, Hash, Headphones, Loader2, Mail, Megaphone, Mic, Network,
  Pause, PhoneCall, PhoneIncoming, PhoneMissed, Play, RefreshCw, Route, Shield, ShieldAlert, Sparkles, UserRound, Users, Video, Wifi,
} from 'lucide-react';
import { api } from '@/lib/api';
import { hueOf, iniOf } from '@/components/services/engine';

type P = { uuid: string | null; who: string; ext: string; st: string };
const LIVE = ['live', 'sb', 'park', 'conf'];

function Av({ who, cls = '' }: { who: string; cls?: string }) { return <span className={`av ${hueOf(who)} ${cls}`}>{iniOf(who)}</span>; }
function Rule({ children }: { children: React.ReactNode }) { return <p className="rule"><Sparkles size={14} />{children}</p>; }
function Soft({ err }: { err?: string | null }) { return err ? <p className="hint warn2" role="status">{err}. Les autres informations restent à jour.</p> : null; }
function Empty({ children }: { children: React.ReactNode }) { return <p className="mute empty2">{children}</p>; }
function Person({ p, pk }: { p: P; pk?: string }) {
  return <span className="node t-user"><Av who={p.who} /><span className="nt">{pk && <span className="pk">{pk}</span>}<b>{p.who}</b>{p.ext && <small className="mono">{p.ext}</small>}</span>{p.st !== 'none' && <span className={`dot ${p.st}`} />}</span>;
}

export function OpsTab({ tab, id, isGc, say, onPoste }: { tab: string; id: string; isGc: boolean; say: (t: string) => void; onPoste: (ext: string) => void }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [keyUser, setKeyUser] = useState<string | null>(null);
  const [play, setPlay] = useState<string | null>(null);
  const [asg, setAsg] = useState<Record<string, string>>({});
  const audio = useRef<HTMLAudioElement | null>(null);
  const base = `/clients/${id}/ops`;

  const load = useCallback((quiet = false) => {
    if (!quiet) { setD(null); setErr(''); }
    return api(`${base}/${tab}${tab === 'keys' && keyUser ? `?user=${keyUser}` : ''}`).then((r) => { setD(r); setErr(''); }).catch((e) => setErr(e.message));
  }, [base, tab, keyUser]);

  useEffect(() => { load(); }, [load]);
  // Les écrans « en direct » se rafraîchissent seuls toutes les 5 secondes.
  useEffect(() => { if (!LIVE.includes(tab)) return; const t = setInterval(() => load(true), 5000); return () => clearInterval(t); }, [tab, load]);
  useEffect(() => () => { audio.current?.pause(); }, [tab]);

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
      {LIVE.includes(tab) ? <span className="livep"><i />En direct, mis à jour toutes les 5 s</span> : <span />}
      <button className="btn ghost sm2" onClick={() => load(true)} aria-label="Relire dans Wazo"><RefreshCw size={14} />Relire</button>
    </div>
  );
  if (err) return <>{head}<p className="err">{err}</p></>;
  if (!d) return <>{head}<p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture dans Wazo…</p></>;

  switch (tab) {
    // ===== À attribuer =====
    case 'prov': {
      const steps = ['Le poste est branché', 'Il demande sa configuration', 'On l’attribue à une ligne', 'Wazo lui envoie ses réglages', 'Il s’enregistre'];
      return (<>{head}
        <div className="psteps stg">{steps.map((l, i) => <span className="pst" key={l}><b className="mono">{i + 1}</b>{l}</span>)}</div>
        <Rule>Un poste détecté n’appartient à personne tant qu’on ne l’attribue pas. {isGc ? 'Tu vois aussi les postes branchés chez des clients pas encore rattachés.' : ''}</Rule>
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
        {d.free.length === 0 && d.detected.length > 0 && <p className="hint">Aucune ligne libre : crée d’abord l’utilisateur et sa ligne dans l’onglet Utilisateurs.</p>}
        {d.running.length > 0 && (<><h3 className="sub3">En cours de mise en service</h3><div className="pairs">{d.running.map((r: any) => (
          <div className="prun" key={r.id}><span className="ni"><Wifi size={16} /></span><span className="nt"><b>{r.who}</b><small className="mono">{r.mac} · {r.model}</small></span>
            <span className="dots">{[0, 1, 2, 3, 4].map((i) => <i key={i} className={i < r.step ? 'ok' : i === r.step ? 'cur' : ''} />)}</span><span className="stp">{r.waiting ? 'Le poste ne s’est pas encore présenté au serveur' : steps[r.step]}</span></div>))}</div>
          {d.running.some((r: any) => r.waiting) && <p className="hint">Un poste préparé attend son premier contact. Vérifie l’adresse de provisioning dans le poste (ou l’option DHCP 66) : elle doit être le lien ci-dessus, avec la clé du client et le « / » final.</p>}</>)}
      </>);
    }

    // ===== Touches de fonction =====
    case 'keys': {
      const sel = d.sel;
      return (<>{head}
        {!sel ? <Empty>Aucun utilisateur n’a encore de poste.</Empty> : (<div className="flow">
          <span className="node t-call wide"><span className="ni"><PhoneCall size={17} /></span><span className="nt"><span className="pk">Poste</span>
            <select className="in" value={sel.uuid} onChange={(e) => setKeyUser(e.target.value)} aria-label="Poste à afficher">{d.choices.map((c: any) => <option key={c.uuid} value={c.uuid}>{c.ext} · {c.who}</option>)}</select>
            <small>{sel.model}</small></span>
            <button className="btn sm2" disabled={!!busy} onClick={() => run('blf', 'Touches de supervision mises à jour', () => api(`${base}/keys/${sel.uuid}/blf`, { method: 'POST', body: {} }))}>{busy === 'blf' ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}Ajouter les collègues</button>
          </span>
          {d.keys.length === 0 ? <><span className="vw" /><Empty>Aucune touche programmée sur ce poste.</Empty></> : (
            <div className="fork stg">{d.keys.map((k: any) => (
              <div className="branch" key={k.pos}><span className="bl mono">Touche {k.pos}</span><span className="vw" />
                <span className={`node ${k.user ? 't-user' : k.type === 'Service' || k.type === 'Renvoi' ? 't-svc' : 't-ext'} kN ${k.self ? 'bad2' : ''}`}><Av who={k.who} /><span className="nt"><span className="pk">{k.type}</span><b>{k.who}</b>{k.self && <small className="err">Vers le poste lui-même : à retirer</small>}</span>{k.user && <span className={`dot ${k.st}`} />}</span></div>))}</div>)}
        </div>)}
        <Rule>« Ajouter les collègues » met une touche de supervision par collègue sur les touches libres, et retire toute touche qui pointe vers le poste lui-même. Les autres touches ne bougent pas.</Rule>
      </>);
    }

    // ===== Présence et renvois =====
    case 'pres':
      return (<>{head}
        <div className="prc stg">{d.cols.map((p: any) => (
          <div className="pcol" key={p.k}>
            <div className={`node ${p.tc}`}><span className="ni">{p.k === 'dnd' ? <Ban size={16} /> : p.k === 'ok' ? <UserRound size={16} /> : <Route size={16} />}</span><span className="nt"><b>{p.l}</b><small>{p.rule}</small></span></div>
            <div className="pus">{p.users.length === 0 && <span className="mute">Personne</span>}{p.users.map((u: any) => (
              <button key={u.uuid} className="pu" disabled={busy === u.uuid} title={u.to ? `Vers ${u.to}` : undefined}
                onClick={() => run(u.uuid, u.dnd ? `${u.who} : Ne pas déranger retiré` : `${u.who} : Ne pas déranger`, () => api(`${base}/pres/${u.uuid}/dnd`, { method: 'PUT', body: { enabled: !u.dnd } }))}>
                <Av who={u.who} /><span>{u.who}{u.to && <small className="mono"> vers {u.to}</small>}</span></button>))}</div>
          </div>))}</div>
        <Rule>Un clic sur une personne met ou retire « Ne pas déranger ». Les renvois se règlent sur la fiche de la personne ou depuis son poste.</Rule>
      </>);

    // ===== Lignes SIP =====
    case 'lines':
      return (<>{head}
        {d.lines.length === 0 ? <Empty>Aucune ligne pour ce client.</Empty> : <div className="pairs stg">{d.lines.map((l: any) => (
          <div className="hrow" key={l.lineId}>
            <span className="node t-user uN"><Av who={l.who} /><span className="nt"><b>{l.who}</b><small>Utilisateur</small></span></span><span className="hw" />
            <span className="node t-route"><span className="ni"><Network size={16} /></span><span className="nt"><span className="pk">Ligne SIP · {l.sip}</span><b className="mono">{l.ext}</b><small>Contexte {l.ctx} · {l.codec}</small></span></span><span className="hw" />
            <button className={`node t-call pN ${l.st}`} onClick={() => onPoste(l.ext)} disabled={l.st === 'none'}><span className={`dot ${l.st}`} /><small>{l.model}</small></button>
          </div>))}</div>}
        <Rule>Les mots de passe SIP ne quittent jamais Wazo : Telora ne les lit pas et ne les affiche pas.</Rule>
      </>);

    // ===== Patron et secrétaire =====
    case 'filt':
      return (<>{head}
        {d.filters.length === 0 ? <Empty>Aucun filtrage patron et secrétaire chez ce client.</Empty> : <div className="gcols stg">{d.filters.map((f: any) => (
          <div className="flow" key={f.id}>
            <div className="node t-call"><span className="ni"><PhoneIncoming size={17} /></span><span className="nt"><span className="pk">Un appel pour</span><b>{f.boss.map((b: P) => b.who).join(', ') || 'Personne'}</b>{f.boss[0]?.ext && <small>Poste {f.boss[0].ext}</small>}</span></div><span className="vw" />
            <div className={`node t-sec ${f.enabled ? '' : 'off2'}`}><span className="ni"><Filter size={17} /></span><span className="nt"><span className="pk">Filtrage{f.enabled ? '' : ' désactivé'}</span><b>{f.name}</b><small>{f.strategy}</small></span></div>
            <div className="fork">
              <div className="branch"><span className="bl">Secrétaire{f.timeout ? `, ${f.timeout} s` : ''}</span><span className="vw" />{f.secr.length ? f.secr.map((p: P, i: number) => <Person key={i} p={p} />) : <span className="mute">Aucune</span>}</div>
              <div className="branch"><span className="bl">Le patron</span><span className="vw" />{f.boss.map((p: P, i: number) => <Person key={i} p={p} />)}</div>
            </div>
          </div>))}</div>}
      </>);

    // ===== Standard =====
    case 'sb':
      return (<>{head}<Soft err={d.err} />
        {d.boards.length === 0 ? <Empty>Pas de standard chez ce client.</Empty> : <div className="gcols stg">{d.boards.map((b: any) => (
          <div className="flow" key={b.uuid}>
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
          <div className="pk2" key={g.id} style={{ marginBottom: 28 }}>
            <div className="col2"><span className="bl">Peuvent intercepter avec {d.code}</span><div className="stg cstack">{g.who.length ? g.who.map((p: P, i: number) => <Person key={i} p={p} />) : <span className="mute">Personne</span>}</div></div>
            <div className="mid2"><span className="hw long" /><span className="node t-route"><span className="ni"><PhoneCall size={16} /></span><span className="nt"><b>{g.name}</b><small>Code {d.code}</small></span></span><span className="hw long" /></div>
            <div className="col2"><span className="bl">Postes interceptables</span><div className="stg cstack">{g.targets.length ? g.targets.map((p: P, i: number) => <Person key={i} p={p} />) : <span className="mute">Aucun</span>}</div></div>
          </div>))}
      </>);

    // ===== Conférences =====
    case 'conf':
      return (<>{head}<Soft err={d.err} />
        {d.rooms.length === 0 ? <Empty>Aucune salle de conférence.</Empty> : <div className="gcols stg">{d.rooms.map((c: any) => (
          <div className="flow" key={c.id}>
            <div className="node t-svc"><span className="ni"><Video size={17} /></span><span className="nt"><span className="pk">Salle {c.num}</span><b>{c.name}</b><small>{c.pin} · {c.now.length} en ligne{c.max ? ` sur ${c.max}` : ''}</small></span></div><span className="vw" />
            <div className="room">{c.now.map((u: any, i: number) => <span key={i} className={`av ${hueOf(u.who)} live`} title={u.who}>{iniOf(u.who)}</span>)}{c.now.length === 0 && <span className="mute rm">Personne pour l’instant</span>}</div>
          </div>))}</div>}
      </>);

    // ===== Parking =====
    case 'park':
      return (<>{head}<Soft err={d.err} />
        {d.lots.length === 0 ? <Empty>Pas de parking d’appels chez ce client.</Empty> : d.lots.map((l: any) => (
          <div key={l.id} style={{ marginBottom: 26 }}><h3 className="sub3">{l.name}{l.num ? ` · ${l.num}` : ''}{l.timeout ? ` · revient après ${l.timeout} s` : ''}</h3>
            <div className="lots stg">{l.slots.map((p: any) => (
              <div className={`lot ${p.busy ? 'busy' : ''}`} key={p.n}><span className="mono ln2">{p.n}</span>
                {p.busy && <span className="car"><Car size={16} /><span className="mono">{p.caller}</span><small>{p.by ? `Garé par ${p.by}` : 'Garé'}{p.since && <> · <b className="mono">{p.since}</b></>}</small></span>}</div>))}</div></div>))}
      </>);

    // ===== Interphone =====
    case 'page':
      return (<>{head}
        {d.pagings.length === 0 ? <Empty>Aucun interphone chez ce client.</Empty> : <div className="gcols stg">{d.pagings.map((p: any) => (
          <div className="flow" key={p.id}>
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
    case 'fax':
      return (<>{head}
        {d.lines.length === 0 ? <><Empty>Aucun numéro ne reçoit de fax chez ce client.</Empty><Rule>Un fax arrive par un numéro entrant dont la destination est « fax vers e-mail ». Ce réglage se fait aujourd’hui dans Wazo ; Telora l’affiche ici dès qu’il existe.</Rule></> : d.lines.map((f: any, i: number) => (
          <div className="hrow" key={i} style={{ marginBottom: 14 }}>
            <div className="node t-call"><span className="ni"><PhoneIncoming size={17} /></span><span className="nt"><span className="pk">Numéro de fax</span><b className="mono">{f.num}</b></span></div><span className="hw" />
            <div className="node t-svc"><span className="ni"><FileText size={17} /></span><span className="nt"><span className="pk">Conversion</span><b>Fax vers PDF</b></span></div><span className="hw" />
            <div className="node t-user"><span className="ni"><Mail size={17} /></span><span className="nt"><span className="pk">Envoyé à</span><b>{f.to}</b></span></div>
          </div>))}
      </>);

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
        <Rule>Écouter, chuchoter et intervenir dans un appel arriveront avec le lot « superviseur » : Wazo le permet, mais il faut d’abord définir qui en a le droit.</Rule>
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
          <span className="nt"><span className="pk">Message d’information, joué avant chaque enregistrement</span><b>{d.announce ?? 'Aucun message chargé'}</b>
            <select className="in" value="" onChange={(e) => e.target.value && run('ann', 'Message d’information enregistré', () => api(`${base}/rec/announce`, { method: 'PUT', body: { sound: e.target.value } }))} aria-label="Choisir le message d’information">
              <option value="">{d.sounds.length ? 'Choisir une annonce' : 'Ajoute d’abord une annonce dans Musiques et annonces'}</option>{d.sounds.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></span></div>
        <div className="vgrid stg" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))' }}>{d.rules.map((r: any) => (
          <button key={r.k} className={`node t-svc permN okN ${r.st === 'on' ? 'on' : r.st}`} disabled={busy === r.k || (!d.announce && r.st === 'off')} aria-pressed={r.st === 'on'}
            onClick={() => run(r.k, r.st === 'on' ? 'Enregistrement coupé' : 'Enregistrement activé', () => api(`${base}/rec/rules/${r.k}`, { method: 'PUT', body: { enabled: r.st !== 'on' } }))}>
            <span className="ni"><Mic size={15} /></span><span className="nt"><b>{r.l}</b><small>{!d.announce && r.st === 'off' ? 'Charge d’abord le message d’information' : 'Pour tous les utilisateurs du client'}</small></span><span className="sw3"><i /></span><span className="pt">{r.st === 'on' ? 'Enregistrés' : r.st === 'part' ? 'Pour certains' : 'Non enregistrés'}</span></button>))}</div>
        <h3 className="sub3">Derniers enregistrements</h3>
        {d.list.length === 0 ? <Empty>Aucun appel enregistré.</Empty> : <div className="pairs stg">{d.list.map((x: any) => { const k = `${x.id}/${x.recs[0]}`; return (
          <button key={x.id} className={`node t-svc sndN ${play === k ? 'play' : ''}`} onClick={() => listen(x.id, x.recs[0])} aria-label={play === k ? 'Arrêter' : `Écouter l’appel de ${x.num}`}>
            <span className="ni">{play === k ? <Pause size={15} /> : <Play size={15} />}</span><span className="mono mute">{x.t}</span><Av who={x.who || x.num} /><span className="nt"><b>{x.who || x.num}</b><small className="mono">{x.num} · {x.dur}</small></span><span className="eq"><i /><i /><i /><i /><i /></span></button>); })}</div>}
        <Rule>Chaque écoute est tracée dans le journal des actions. Les enregistrements restent dans Wazo.</Rule>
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
          <button key={r.id} className={`node t-sec permN ${r.on ? 'on' : ''}`} aria-pressed={r.on} disabled={busy === `p${r.id}`}
            onClick={() => run(`p${r.id}`, r.on ? `${r.name} désactivé` : `${r.name} activé`, () => api(`${base}/perm/${r.id}`, { method: 'PUT', body: { enabled: !r.on } }))}>
            <span className="ni"><Shield size={16} /></span><span className="nt"><b>{r.name}</b><small>{r.mode} <span className="mono">{r.m}</span> · {r.who}</small></span><span className="sw3"><i /></span><span className="pt">{r.on ? 'Actif' : 'Inactif'}</span></button>))}</div>}
      </>);

    // ===== Liste noire =====
    case 'block':
      return (<>{head}<Soft err={d.err} />
        <div className="flow">
          <div className="node t-call"><span className="ni"><PhoneIncoming size={17} /></span><span className="nt"><span className="pk">Un appel entrant</span><b>Avant de sonner</b><small>Wazo vérifie le numéro</small></span></div><span className="vw" />
          <div className="node t-sec"><span className="ni"><Ban size={17} /></span><span className="nt"><span className="pk">Liste noire</span><b>{d.numbers.length} numéro{d.numbers.length > 1 ? 's' : ''} bloqué{d.numbers.length > 1 ? 's' : ''}</b><small>L’appelant n’arrive pas jusqu’au poste</small></span></div>
          <div className="fork stg">{d.numbers.map((b: any) => <div className="branch" key={b.n}><span className="vw" /><span className="node t-sec"><span className="nt"><b className="mono">{b.n}</b><small>{b.l}</small></span></span></div>)}</div>
        </div>
        <Rule>Dans Wazo, chaque utilisateur tient sa propre liste noire depuis son application : un administrateur peut la lire, pas la modifier. Telora affiche donc ces listes sans pouvoir y toucher.</Rule>
      </>);

    // ===== Alertes =====
    case 'alerts':
      return (<>{head}<Soft err={d.err} />
        <div className="vgrid stg" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))' }}>{d.rules.map((r: any) => (
          <button key={r.k} className={`node t-call permN alN ${r.on ? 'on' : ''}`} aria-pressed={r.on} disabled={busy === r.k}
            onClick={() => run(r.k, r.on ? 'Alerte désactivée' : 'Alerte activée', () => api(`${base}/alerts/${r.k}`, { method: 'PUT', body: { enabled: !r.on } }))}>
            <span className="ni"><ShieldAlert size={15} /></span><span className="nt"><b>{r.l}</b><small>Surveillé sur les 7 derniers jours</small></span><span className="sw3"><i /></span><span className="pt">{r.on ? 'Surveillé' : 'Ignoré'}</span></button>))}</div>
        <h3 className="sub3">Appels suspects détectés</h3>
        {d.recent.length === 0 ? <Empty>Rien de suspect sur les 7 derniers jours.</Empty> : <div className="tl stg">{d.recent.map((a: any, i: number) => (
          <div className="tle" key={i}><span className="ni" style={{ ['--tc' as any]: 'var(--warn)' }}><ShieldAlert size={15} /></span><div><b>{a.l}</b><small><span className="mono">{a.t}</span>{a.who ? ` · depuis ${a.who}` : ''}</small></div></div>))}</div>}
        <Rule>Telora détecte ces appels dans le journal. L’envoi automatique d’un e-mail ou d’un SMS viendra dans un prochain lot.</Rule>
      </>);

    // ===== Trunks et sorties =====
    case 'out':
      return (<>{head}
        {d.routes.length === 0 ? <Empty>Aucune sortie configurée pour ce client.</Empty> : d.routes.map((o: any) => (
          <div className="flow" key={o.id} style={{ marginBottom: 30 }}>
            <div className="node t-user"><span className="ni"><Users size={17} /></span><span className="nt"><span className="pk">Un poste appelle l’extérieur</span><b>Tous les postes du client</b>{d.cid && <small>Numéro principal : <span className="mono">{d.cid}</span></small>}</span></div><span className="vw" />
            <div className={`node t-route ${o.enabled ? '' : 'off2'}`}><span className="ni"><Route size={17} /></span><span className="nt"><span className="pk">Sortie{o.enabled ? '' : ' désactivée'}</span><b>{o.name}</b>
              <span className="chips">{o.patterns.map((p: any, i: number) => <span className="chip mono" key={i}>{p.p}{p.cid ? ` · présente ${p.cid}` : ''}</span>)}</span></span></div>
            <div className="fork">{o.trunks.length === 0 ? <div className="branch"><span className="vw" /><span className="err">Aucun trunk : les appels ne sortent pas</span></div> : o.trunks.map((t: string, i: number) => (
              <div className="branch" key={i}><span className="bl">{i === 0 ? 'En premier' : 'Si indisponible'}</span><span className="vw" /><div className={`node ${i === 0 ? 't-call' : 't-ext'}`}><span className="ni"><Network size={17} /></span><span className="nt"><span className="pk">{i === 0 ? 'Trunk principal' : 'Trunk de secours'}</span><b>{t}</b></span></div></div>))}</div>
          </div>))}
        {d.trunks.length > 0 && <><h3 className="sub3">Trunks déclarés</h3><div className="trk stg">{d.trunks.map((t: any) => <span className="node t-ext" key={t.id}><span className="ni"><Network size={16} /></span><span className="nt"><b>{t.name}</b><small>{t.used ? `Utilisé par ${t.used} sortie(s)` : 'Inutilisé'}{t.ctx ? ` · contexte ${t.ctx}` : ''}</small></span></span>)}</div></>}
      </>);
  }
  return null;
}

export const OPS_TABS = ['prov', 'keys', 'pres', 'lines', 'filt', 'sb', 'pick', 'conf', 'park', 'page', 'dir', 'fax', 'codes', 'live', 'cdr', 'rec', 'stats', 'perm', 'block', 'alerts', 'out'];
