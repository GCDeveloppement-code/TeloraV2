'use client';
// Fiche client (équipes GC) : partir d'un modèle, ou garder l'installation du client comme modèle.
import { useState } from 'react';
import { Check, Layers, Loader2, Save } from '@/components/icons';
import { api } from '@/lib/api';
import { useApi } from '@/lib/cache';
import { Q, Sw } from '@/components/ops/rk-ui';
import { type Known, TemplateFields } from './TemplateFields';
import { people, type Pick, switchTo, type Template } from './templates';
import './templates.css';

export const useTemplates = (on = true) => useApi<Template[]>(on ? '/templates' : null, { fresh: 10000 });
type Common = { id: string; before: () => Promise<unknown>; onCancel: () => void };

export function ApplyTemplate({ id, known, empty, first, before, onCancel, onDone }: Common & { known: Known[]; empty: boolean; first?: string; onDone: (name: string) => void }) {
  const { data: list, error } = useTemplates();
  const [v, set] = useState<Pick>({ tpl: '', rows: [], roles: {}, wire: empty });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const start = first && !v.tpl && list?.find((t) => t.id === first); if (start) set(switchTo(start, v, !known.length));
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!v.tpl || busy) return; setBusy(true); setErr('');
    try { await before(); const r = await api<{ name: string }>(`/clients/${id}/template`, { method: 'POST', body: { template: v.tpl, people: people(v), wire: v.wire } }); onDone(r.name); }
    catch (x: any) { setErr(x.message); setBusy(false); }
  }
  return (
    <form className="acf tpa" onSubmit={submit}>
      {error ? <p className="err" role="alert">{error}</p> : !list ? <p className="loading"><Loader2 size={16} className="spin" />Chargement…</p> : <TemplateFields list={list} v={v} set={set} known={known} />}
      {v.tpl && !empty && <div className="tpw"><span>Remplacer le chemin des appels et les horaires<Q t="Sinon les groupes, files et menus du modèle s’ajoutent, sans changer où arrivent les appels." /></span><Sw on={v.wire} set={(wire) => set({ ...v, wire })} label="Remplacer le chemin des appels et les horaires" /></div>}
      {err && <p className="hint err full" role="alert">{err}</p>}
      <div className="acfa"><button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Annuler</button>
        <button className="btn pri" disabled={!v.tpl || busy}>{busy ? <Loader2 size={15} className="spin" /> : <Layers size={15} />}Mettre dans le brouillon</button></div>
    </form>);
}

export function SaveTemplate({ id, name, before, onCancel, onDone }: Common & { name: string; onDone: (name: string) => void }) {
  const { data: list, reload } = useTemplates();
  const [l, setL] = useState(name.slice(0, 40)); const [rep, setRep] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [lost, setLost] = useState<string[] | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!l.trim() || busy) return; setBusy(true); setErr('');
    try { await before(); const r = await api<{ dropped: string[] }>(`/clients/${id}/template/save`, { method: 'POST', body: { name: l.trim(), replace: rep || undefined } }); reload(); if (r.dropped.length) setLost(r.dropped); else onDone(l.trim()); }
    catch (x: any) { setErr(x.message); }
    setBusy(false);
  }
  if (lost) return (
    <div className="acf tpa"><p role="status">Modèle « {l.trim()} » enregistré. Destinations à choisir dans Admin, car elles sont propres à ce client :</p>
      <ul className="tpx">{lost.map((x) => <li key={x}>{x}</li>)}</ul>
      <div className="acfa"><button type="button" className="btn pri" onClick={() => onDone(l.trim())}><Check size={15} />Terminé</button></div></div>);
  return (
    <form className="acf tpa" onSubmit={submit}>
      <label className="fl"><span>Enregistrer dans</span><select className="in" value={rep} onChange={(e) => { setRep(e.target.value); const t = list?.find((x) => x.id === e.target.value); setL(t ? t.l : name.slice(0, 40)); }}>
        <option value="">Nouveau modèle</option>{list?.map((t) => <option key={t.id} value={t.id}>Remplacer « {t.l} »</option>)}</select></label>
      <label className="fl"><span>Nom du modèle</span><input className="in" value={l} maxLength={40} onChange={(e) => setL(e.target.value)} autoFocus /></label>
      {err && <p className="hint err full" role="alert">{err}</p>}
      <div className="acfa"><button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Annuler</button>
        <button className="btn pri" disabled={!l.trim() || busy}>{busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />}Enregistrer</button></div>
    </form>);
}

// Points laissés par le modèle, à cocher au fur et à mesure.
export function TemplateTodo({ tpl, done }: { tpl: { l: string; todo: string[] }; done: (i: number) => void }) {
  const k = tpl.todo.length;
  return (
    <details className="syni tpt" open><summary><Layers size={15} /><b>Modèle {tpl.l}</b>{k} point{k > 1 ? 's' : ''} à reprendre avant de publier</summary>
      <ul>{tpl.todo.map((t, i) => <li key={t}><span>{t}</span><button type="button" className="ico" onClick={() => done(i)} aria-label={`Fait : ${t}`} title="Fait"><Check size={15} /></button></li>)}</ul></details>);
}
