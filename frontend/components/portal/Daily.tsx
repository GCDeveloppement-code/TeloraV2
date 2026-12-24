'use client';
// Les réglages du quotidien : renvois, messages des boîtes partagées, fermetures prévues.
import { useContext, useState } from 'react';
import { Plus, Trash2 } from '@/components/icons';
import { api } from '@/lib/api';
import { Ask, Card, PARIS, Say, dayFr, dur, tel, useBlock, when, type Closure, type HomeData } from './parts';

type Person = { uuid: string; name: string; ext: string; mode: 'ok' | 'fwd' | 'dnd'; to: string; number: string };
type Msg = { id: string; from: string; at: string | null; duration: number };
type Box = { vm: number; name: string; messages: Msg[] };

export function Forwards() {
  const { data, setData, wait } = useBlock<{ people: Person[] }>('/portal/forwards');
  const [q, setQ] = useState('');
  const list = data?.people.filter((x) => `${x.name} ${x.ext}`.toLowerCase().includes(q.trim().toLowerCase())) ?? [];
  return <Card title="Où sonnent les appels de chacun">{wait ?? <>
    {data!.people.length > 8 && <label className="esp-f"><span>Chercher une personne</span><input className="in" type="search" value={q} onChange={(e) => setQ(e.target.value)} /></label>}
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
      <select className="in" aria-label={`Appels de ${x.name}`} value={edit ? 'fwd' : x.mode} disabled={busy} onChange={(e) => { const v = e.target.value as Person['mode']; if (v === 'fwd') start(); else if (v !== x.mode) save(v); else setEdit(false); }}>
        <option value="ok">Sonne normalement</option><option value="fwd">Renvoyer</option><option value="dnd">Ne pas déranger</option></select></div>
      {x.mode === 'fwd' && !edit && <div className="esp-to"><span>Vers {x.to}</span><button className="btn sm2" onClick={start} aria-label={`Modifier le renvoi de ${x.name}`}>Modifier</button></div>}
      {edit && <form className="esp-ed" onSubmit={(e) => { e.preventDefault(); save('fwd', n); }}>
        <label className="esp-f"><span>Vers quel numéro ?</span><input className="in" type="tel" autoFocus required maxLength={30} value={n} aria-invalid={!!err} aria-describedby={err ? `e${x.uuid}` : undefined} onChange={(e) => { setN(e.target.value); setErr(''); }} /></label>
        {err && <p id={`e${x.uuid}`} className="esp-err" role="alert">{err}</p>}
        <div className="esp-acts"><button type="button" className="btn" onClick={() => setEdit(false)}>Annuler</button><button className="btn pri" disabled={busy}>Renvoyer</button></div></form>}</li>
  );
}

export function Messages() {
  const { say, fail } = useContext(Say);
  const { data, setData, wait } = useBlock<{ boxes: Box[] }>('/portal/messages');
  const [del, setDel] = useState<{ vm: number; m: Msg } | null>(null), [busy, setBusy] = useState(false);
  async function remove() {
    if (!del) return; setBusy(true);
    try { setData(await api(`/portal/messages/${del.vm}/${encodeURIComponent(del.m.id)}`, { method: 'DELETE' })); say('Message supprimé'); } catch (e) { fail(e); }
    setBusy(false); setDel(null);
  }
  const boxes = data?.boxes ?? [], many = boxes.length > 1;
  return <Card title="Boîtes vocales partagées">{wait ?? (boxes.every((b) => !b.messages.length) ? <p className="esp-none">Aucun message.</p> : <div className="esp-scr">{boxes.filter((b) => b.messages.length).map((b) => <div key={b.vm}>{many && <h3>{b.name}</h3>}
    <ul className="esp-l">{b.messages.map((m) => <li key={m.id}><div className="esp-row"><span className="esp-who"><b>{tel(m.from)}</b><small>{m.at ? `${when(m.at)}, ` : ''}{dur(m.duration)}</small></span>
      <button className="ico" aria-label={`Supprimer le message de ${tel(m.from)}`} onClick={() => setDel({ vm: b.vm, m })}><Trash2 size={18} /></button></div>
      <audio controls preload="none" aria-label={`Message de ${tel(m.from)}`} src={`/api/portal/messages/${b.vm}/${encodeURIComponent(m.id)}/audio`} /></li>)}</ul></div>)}</div>)}
    {del && <Ask title="Supprimer ce message ?" ok="Supprimer" busy={busy} onOk={remove} onClose={() => setDel(null)}><p>Message de {tel(del.m.from)}. Il ne pourra pas être récupéré.</p></Ask>}</Card>;
}

export function Closures({ list, onHome }: { list: Closure[]; onHome: (d: HomeData) => void }) {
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
  return <Card title="Fermetures prévues" right={!add && <button className="btn" onClick={() => { setF({ label: '', from: '', to: '' }); setErr(''); setAdd(true); }}><Plus size={16} />Ajouter</button>}>
    {add && <form className="esp-ed" onSubmit={save}>
      <label className="esp-f"><span>Motif</span><input className="in" autoFocus required maxLength={60} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></label>
      <div className="esp-2"><label className="esp-f"><span>Premier jour</span><input className="in" type="date" required min={today} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: f.to && f.to < e.target.value ? e.target.value : f.to })} /></label>
        <label className="esp-f"><span>Dernier jour</span><input className="in" type="date" required min={f.from || today} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label></div>
      {err && <p className="esp-err" role="alert">{err}</p>}
      <div className="esp-acts"><button type="button" className="btn" onClick={() => setAdd(false)}>Annuler</button><button className="btn pri" disabled={busy}>Ajouter</button></div></form>}
    {list.length > 0 ? <ul className="esp-l">{list.map((c) => <li key={c.id}><div className="esp-row"><span className="esp-who"><b>{c.label}{c.now && <span className="esp-tag">En cours</span>}</b><small className="cap">{span(c)}</small></span>
      <button className="ico" aria-label={`Supprimer ${c.label}`} onClick={() => setDel(c)}><Trash2 size={18} /></button></div></li>)}</ul> : !add && <p className="esp-none">Aucune fermeture prévue.</p>}
    {del && <Ask title={del.now ? 'Arrêter cette fermeture ?' : 'Supprimer cette fermeture ?'} ok={del.now ? 'Rouvrir' : 'Supprimer'} busy={busy} onOk={remove} onClose={() => setDel(null)}><p><b>{del.label}</b><br /><span className="cap">{span(del)}</span></p></Ask>}</Card>;
}

