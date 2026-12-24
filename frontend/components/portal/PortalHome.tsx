'use client';
// Le strict minimum : ouvert ou fermé, renvois, messages, fermetures prévues, appels manqués.
// Chaque bloc n'apparaît que si GC l'a permis, et se lit seul : une panne n'emporte pas les autres.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Loader2, LogOut, Mail, Phone, Plus, Trash2 } from '@/components/icons';
import { api } from '@/lib/api';
import { Shell } from './Shell';

type Closure = { id: string; label: string; from: string; to: string; now: boolean };
type State = { open: boolean; line: string; byClosure: boolean; ifClosed: string | null; can: boolean };
export type HomeData = { client: string; partner: { name: string; color: string }; perms: Record<'open' | 'exc' | 'fwd' | 'vm' | 'miss', boolean>; contact: { email: string | null; phone: string | null }; state: State | { error: string } | null; closures: Closure[] };
type Person = { uuid: string; name: string; ext: string; mode: 'ok' | 'fwd' | 'dnd'; to: string; number: string };
type Msg = { id: string; from: string; at: string | null; duration: number };
type Box = { vm: number; name: string; messages: Msg[] };
type Missed = { id: number; from: string; name: string; to: string; at: string };

const Say = createContext<{ say: (t: string) => void; fail: (e: any) => void }>({ say: () => {}, fail: () => {} });
const PARIS = { timeZone: 'Europe/Paris' } as const;
const when = (iso: string) => {
  const d = new Date(iso), k = (x: Date) => x.toLocaleDateString('sv-SE', PARIS), h = d.toLocaleTimeString('fr-FR', { ...PARIS, hour: '2-digit', minute: '2-digit' });
  const n = Math.round((Date.parse(k(new Date())) - Date.parse(k(d))) / 86400000);
  return `${n === 0 ? 'Aujourd’hui' : n === 1 ? 'Hier' : d.toLocaleDateString('fr-FR', { ...PARIS, weekday: 'long', day: 'numeric', month: 'long' })} à ${h}`;
};
const dayFr = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const dur = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}` : `${s} s`);
const tel = (n: string) => (/^0\d{9}$/.test(n) ? n.replace(/(\d\d)(?=\d)/g, '$1 ') : n);

// Fenêtre de confirmation : Échap, piège à focus et retour au bouton sont ceux du navigateur.
function Ask({ title, children, ok, busy, onOk, onClose }: { title: string; children?: React.ReactNode; ok: string; busy: boolean; onOk: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="esp-dlg" aria-labelledby="esp-ask" onClose={onClose}><form method="dialog" onSubmit={(e) => { e.preventDefault(); onOk(); }}><h2 id="esp-ask">{title}</h2>{children}
    <div className="esp-acts"><button type="button" className="esp-b" onClick={() => ref.current?.close()}>Annuler</button><button className="esp-b pri" disabled={busy}>{ok}</button></div></form></dialog>;
}

// Lecture d'un bloc, avec reprise possible en cas d'échec.
function useBlock<T>(path: string) {
  const { fail } = useContext(Say);
  const [data, setData] = useState<T | null>(null), [err, setErr] = useState('');
  const load = useCallback(() => { setErr(''); api<T>(path).then(setData).catch((e) => { if (e.status === 401) fail(e); else setErr(e.message); }); }, [path, fail]);
  useEffect(load, [load]);
  const wait = err ? <div className="esp-oops"><p role="alert">{err}</p><button className="esp-b" onClick={load}>Réessayer</button></div> : !data ? <p className="esp-load"><span className="spin"><Loader2 size={18} /></span>Lecture…</p> : null;
  return { data, setData, wait };
}

function Card({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return <section className="esp-card" aria-label={title}><div className="esp-ct"><h2>{title}</h2>{right}</div>{children}</section>;
}

export function PortalHome({ first, onOut }: { first: HomeData; onOut: () => void }) {
  const [h, setH] = useState(first);
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null), read = useRef(Date.now());
  const say = useCallback((t: string) => { setToast(t); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setToast(''), 5000); }, []);
  const fail = useCallback((e: any) => { if (e.status === 401) onOut(); else say(e.message); }, [onOut, say]);
  const put = useCallback((d: HomeData) => { read.current = Date.now(); setH(d); }, []);
  const ctx = useRef({ say, fail }); ctx.current.say = say; ctx.current.fail = fail;

  // L'état ouvert ou fermé change avec l'heure : relu toutes les 5 minutes et au retour sur la page.
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible' && Date.now() - read.current > 60_000) { read.current = Date.now(); api<HomeData>('/portal').then(put).catch((e) => { if (e.status === 401) fail(e); }); } };
    const t = setInterval(again, 300_000);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', again); };
  }, [put, fail]);

  const p = h.perms;
  return (
    <Say.Provider value={ctx.current}>
      <Shell partner={h.partner} client={h.client} right={<button className="esp-b" onClick={() => api('/portal/logout', { method: 'POST', body: {} }).catch(() => null).then(onOut)}><LogOut size={16} />Se déconnecter</button>}>
        <Status s={h.state} onHome={put} />
        <div className="esp-grid">
          {(p.fwd || p.exc) && <div className="esp-col">{p.fwd && <Forwards />}{p.exc && <Closures list={h.closures} onHome={put} />}</div>}
          {(p.vm || p.miss) && <div className="esp-col">{p.vm && <Messages />}{p.miss && <MissedCalls />}</div>}
        </div>
        {(h.contact.phone || h.contact.email) && <section className="esp-card esp-help" aria-label="Contact"><h2>Besoin d’un autre changement ?</h2>
          <div>{h.contact.phone && <a className="esp-b" href={`tel:${h.contact.phone.replace(/[ .]/g, '')}`}><Phone size={16} />{h.contact.phone}</a>}
            {h.contact.email && <a className="esp-b" href={`mailto:${h.contact.email}`}><Mail size={16} />{h.contact.email}</a>}</div></section>}
        <div className="esp-toast" role="status">{toast && <span>{toast}</span>}</div>
      </Shell>
    </Say.Provider>
  );
}

function Status({ s, onHome }: { s: HomeData['state']; onHome: (d: HomeData) => void }) {
  const { say, fail } = useContext(Say);
  const [ask, setAsk] = useState(false), [busy, setBusy] = useState(false);
  if (!s) return <h1 className="esp-sr">Votre téléphonie</h1>;
  if ('error' in s) return <section className="esp-st"><div><h1>Votre téléphonie</h1><p role="alert">{s.error}</p></div></section>;
  async function act(path: string, done: string) {
    setBusy(true);
    try { onHome(await api<HomeData>(path, { method: 'POST', body: {} })); say(done); } catch (e) { fail(e); }
    setBusy(false); setAsk(false);
  }
  return (
    <section className={`esp-st ${s.open ? 'on' : ''}`} aria-label="État actuel">
      <div><h1>{s.open ? 'Ouvert' : 'Fermé'}</h1><p>{s.line}</p></div>
      {s.can && s.open && <button className="esp-b" onClick={() => setAsk(true)}>Fermer jusqu’à demain</button>}
      {s.can && s.byClosure && <button className="esp-b" disabled={busy} onClick={() => act('/portal/reopen', 'Vous êtes de nouveau ouvert')}>Rouvrir maintenant</button>}
      {ask && <Ask title="Fermer jusqu’à demain ?" ok="Fermer" busy={busy} onOk={() => act('/portal/close', 'Vous êtes fermé')} onClose={() => setAsk(false)}><p>{s.ifClosed}</p></Ask>}
    </section>
  );
}

function Forwards() {
  const { data, setData, wait } = useBlock<{ people: Person[] }>('/portal/forwards');
  const [q, setQ] = useState('');
  const list = data?.people.filter((x) => `${x.name} ${x.ext}`.toLowerCase().includes(q.trim().toLowerCase())) ?? [];
  return <Card title="Renvois">{wait ?? <>
    {data!.people.length > 8 && <label className="esp-f"><span>Chercher une personne</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></label>}
    <ul className="esp-l esp-scr">{list.map((x) => <Forward key={x.uuid} x={x} onDone={setData} />)}</ul>
    {list.length === 0 && <p className="esp-none">Personne.</p>}</>}</Card>;
}

function Forward({ x, onDone }: { x: Person; onDone: (d: { people: Person[] }) => void }) {
  const { say, fail } = useContext(Say);
  const [edit, setEdit] = useState(false), [n, setN] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  async function save(mode: Person['mode'], number?: string) {
    setBusy(true); setErr('');
    try {
      onDone(await api(`/portal/forwards/${x.uuid}`, { method: 'PUT', body: { mode, ...(number ? { number } : {}) } })); setEdit(false);
      say(mode === 'ok' ? `${x.name} : les appels sonnent normalement` : mode === 'dnd' ? `${x.name} : ne pas déranger` : `${x.name} : appels renvoyés`);
    } catch (e: any) { if (mode === 'fwd' && e.status === 400) setErr(e.message); else fail(e); }
    setBusy(false);
  }
  const start = () => { setN(x.number); setErr(''); setEdit(true); };
  return (
    <li><div className="esp-row"><span className="esp-who"><b>{x.name}</b><small>Poste {x.ext}</small></span>
      <select aria-label={`Appels de ${x.name}`} value={edit ? 'fwd' : x.mode} disabled={busy} onChange={(e) => { const v = e.target.value as Person['mode']; if (v === 'fwd') start(); else if (v !== x.mode) save(v); else setEdit(false); }}>
        <option value="ok">Sonne normalement</option><option value="fwd">Renvoyer</option><option value="dnd">Ne pas déranger</option></select></div>
      {x.mode === 'fwd' && !edit && <div className="esp-to"><span>Vers {x.to}</span><button className="esp-lk" onClick={start} aria-label={`Modifier le renvoi de ${x.name}`}>Modifier</button></div>}
      {edit && <form className="esp-ed" onSubmit={(e) => { e.preventDefault(); save('fwd', n); }}>
        <label className="esp-f"><span>Vers quel numéro ?</span><input type="tel" autoFocus required maxLength={30} value={n} aria-invalid={!!err} aria-describedby={err ? `e${x.uuid}` : undefined} onChange={(e) => { setN(e.target.value); setErr(''); }} /></label>
        {err && <p id={`e${x.uuid}`} className="esp-err" role="alert">{err}</p>}
        <div className="esp-acts"><button type="button" className="esp-b" onClick={() => setEdit(false)}>Annuler</button><button className="esp-b pri" disabled={busy}>Renvoyer</button></div></form>}</li>
  );
}

function Messages() {
  const { say, fail } = useContext(Say);
  const { data, setData, wait } = useBlock<{ boxes: Box[] }>('/portal/messages');
  const [del, setDel] = useState<{ vm: number; m: Msg } | null>(null), [busy, setBusy] = useState(false);
  async function remove() {
    if (!del) return; setBusy(true);
    try { setData(await api(`/portal/messages/${del.vm}/${encodeURIComponent(del.m.id)}`, { method: 'DELETE' })); say('Message supprimé'); } catch (e) { fail(e); }
    setBusy(false); setDel(null);
  }
  const boxes = data?.boxes ?? [], many = boxes.length > 1;
  return <Card title="Messages">{wait ?? (boxes.every((b) => !b.messages.length) ? <p className="esp-none">Aucun message.</p> : <div className="esp-scr">{boxes.filter((b) => b.messages.length).map((b) => <div key={b.vm}>{many && <h3>{b.name}</h3>}
    <ul className="esp-l">{b.messages.map((m) => <li key={m.id}><div className="esp-row"><span className="esp-who"><b>{tel(m.from)}</b><small>{m.at ? `${when(m.at)}, ` : ''}{dur(m.duration)}</small></span>
      <button className="esp-i" aria-label={`Supprimer le message de ${tel(m.from)}`} onClick={() => setDel({ vm: b.vm, m })}><Trash2 size={18} /></button></div>
      <audio controls preload="none" aria-label={`Message de ${tel(m.from)}`} src={`/api/portal/messages/${b.vm}/${encodeURIComponent(m.id)}/audio`} /></li>)}</ul></div>)}</div>)}
    {del && <Ask title="Supprimer ce message ?" ok="Supprimer" busy={busy} onOk={remove} onClose={() => setDel(null)}><p>Message de {tel(del.m.from)}. Il ne pourra pas être récupéré.</p></Ask>}</Card>;
}

function Closures({ list, onHome }: { list: Closure[]; onHome: (d: HomeData) => void }) {
  const { say, fail } = useContext(Say);
  const today = new Date().toLocaleDateString('sv-SE', PARIS);
  const [add, setAdd] = useState(false), [f, setF] = useState({ label: '', from: '', to: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [del, setDel] = useState<Closure | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (busy) return; setBusy(true); setErr('');
    try { onHome(await api('/portal/closures', { method: 'POST', body: { ...f, to: f.to || f.from } })); setAdd(false); say('Fermeture ajoutée'); } catch (x: any) { if (x.status === 400) setErr(x.message); else fail(x); }
    setBusy(false);
  }
  async function remove() {
    if (!del) return; setBusy(true);
    try { onHome(await api(`/portal/closures/${del.id}`, { method: 'DELETE' })); say(del.now ? 'Vous êtes de nouveau ouvert' : 'Fermeture supprimée'); } catch (e) { fail(e); }
    setBusy(false); setDel(null);
  }
  const span = (c: Closure) => (c.from === c.to ? dayFr(c.from) : `Du ${dayFr(c.from)} au ${dayFr(c.to)}`);
  return <Card title="Fermetures prévues" right={!add && <button className="esp-b" onClick={() => { setF({ label: '', from: '', to: '' }); setErr(''); setAdd(true); }}><Plus size={16} />Ajouter</button>}>
    {add && <form className="esp-ed" onSubmit={save}>
      <label className="esp-f"><span>Motif</span><input autoFocus required maxLength={60} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></label>
      <div className="esp-2"><label className="esp-f"><span>Premier jour</span><input type="date" required min={today} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: f.to && f.to < e.target.value ? e.target.value : f.to })} /></label>
        <label className="esp-f"><span>Dernier jour</span><input type="date" required min={f.from || today} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label></div>
      {err && <p className="esp-err" role="alert">{err}</p>}
      <div className="esp-acts"><button type="button" className="esp-b" onClick={() => setAdd(false)}>Annuler</button><button className="esp-b pri" disabled={busy}>Ajouter</button></div></form>}
    {list.length > 0 ? <ul className="esp-l">{list.map((c) => <li key={c.id}><div className="esp-row"><span className="esp-who"><b>{c.label}{c.now && <span className="esp-tag">En cours</span>}</b><small className="cap">{span(c)}</small></span>
      <button className="esp-i" aria-label={`Supprimer ${c.label}`} onClick={() => setDel(c)}><Trash2 size={18} /></button></div></li>)}</ul> : !add && <p className="esp-none">Aucune fermeture prévue.</p>}
    {del && <Ask title={del.now ? 'Arrêter cette fermeture ?' : 'Supprimer cette fermeture ?'} ok={del.now ? 'Rouvrir' : 'Supprimer'} busy={busy} onOk={remove} onClose={() => setDel(null)}><p><b>{del.label}</b><br /><span className="cap">{span(del)}</span></p></Ask>}</Card>;
}

function MissedCalls() {
  const { data, wait } = useBlock<{ calls: Missed[] }>('/portal/missed');
  return <Card title="Appels manqués, 7 derniers jours">{wait ?? (data!.calls.length ? <ul className="esp-l esp-scr">{data!.calls.map((c) => <li key={c.id}><div className="esp-row"><span className="esp-who"><b>{/^\+?\d{4,}$/.test(c.from) ? <a href={`tel:${c.from}`}>{tel(c.from)}</a> : c.from}</b>
    <small>{when(c.at)}{c.name ? `, ${c.name}` : ''}{c.to ? `, pour ${c.to}` : ''}</small></span></div></li>)}</ul> : <p className="esp-none">Aucun appel manqué.</p>)}</Card>;
}
