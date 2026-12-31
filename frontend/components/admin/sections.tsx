'use client';
// Parties de la page Admin qui ont leur propre éditeur.
import { RingPlay } from '@/components/ops/RingPlay';
import { useEffect, useState } from 'react';
import { Cable, Check, Copy, KeyRound, Loader2, Lock, Phone, PlugZap, Plus, RotateCcw, Trash2, TriangleAlert, X } from '@/components/icons';
import { api } from '@/lib/api';
import { useApi } from '@/lib/cache';
import { LHead, LP, LRow, LSearch } from '@/components/lp/ListPanel';
import { ThemeNav } from '@/components/ops/ThemeNav';
import { Lbl, Sw } from '@/components/ops/rk-ui';
import '@/components/ops/raccordement.css';
import { NumField, numErr, Row, type Setting, SettingRow, when } from './fields';

export type Draft = Record<string, any>;
export type SetFn = (k: string, v: any) => void;
export const valueOf = (s: Setting, d: Draft) => (s.k in d ? (d[s.k] === null ? s.base : d[s.k]) : s.value);
export type P = { s: Setting; draft: Draft; set: SetFn; hit?: string | null };
export const resetOf = ({ s, draft, set }: P) => (s.source === 'admin' && draft[s.k] !== null ? () => set(s.k, null) : undefined);

// ---------- numérotation des nouveaux clients ----------
export function Numbering({ labels, ...p }: P & { labels: Record<string, string> }) {
  const v = valueOf(p.s, p.draft) as Record<string, [string, string]>;
  const put = (k: string, i: 0 | 1, x: string) => { const r = [...v[k]] as [string, string]; r[i] = x; p.set(p.s.k, { ...v, [k]: r }); };
  return (
    <Row k={p.s.k} l={p.s.l} q={p.s.q} wide mod={p.s.k in p.draft} hit={p.hit} onReset={resetOf(p)}>
      <span className="adg">{Object.entries(labels).map(([k, l]) => <span key={k} className="adgr"><span>{l}</span><NumField v={v[k][0]} set={(x) => put(k, 0, x)} label={`${l}, premier numéro`} /><small>à</small><NumField v={v[k][1]} set={(x) => put(k, 1, x)} label={`${l}, dernier numéro`} /></span>)}</span>
    </Row>);
}

// ---------- semaine type ----------
type Hours = { days: number[]; bands: [number, number][] };
export const DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
export const hh = (n: number) => `${String(Math.floor(n)).padStart(2, '0')}:${String(Math.round((n % 1) * 60)).padStart(2, '0')}`;
export const TIMES = Array.from({ length: 97 }, (_, i) => i / 4);
export function WeekHours(p: P) {
  const v = valueOf(p.s, p.draft) as Hours;
  const band = (i: number, j: 0 | 1, x: number) => p.set(p.s.k, { ...v, bands: v.bands.map((b, n) => (n === i ? (j ? [b[0], x] : [x, b[1]]) : b)) });
  const last = v.bands[v.bands.length - 1][1];
  const pick = (i: number, j: 0 | 1, l: string) => { const min = j ? v.bands[i][0] : i ? v.bands[i - 1][1] : -1, max = j ? v.bands[i + 1]?.[0] ?? 24.25 : v.bands[i][1];
    return <select className="in num" value={v.bands[i][j]} onChange={(e) => band(i, j, Number(e.target.value))} aria-label={l}>{TIMES.filter((t) => t > min && t < max).map((t) => <option key={t} value={t}>{hh(t)}</option>)}</select>; };
  return (
    <Row k={p.s.k} l={p.s.l} q={p.s.q} wide mod={p.s.k in p.draft} hit={p.hit} onReset={resetOf(p)}>
      <span className="adch" role="group" aria-label="Jours ouverts">{DAYS.map((d, i) => { const on = v.days.includes(i); return <button key={d} type="button" className={`chip pick ${on ? 'on' : ''}`} aria-pressed={on} disabled={on && v.days.length === 1} onClick={() => p.set(p.s.k, { ...v, days: on ? v.days.filter((x) => x !== i) : [...v.days, i].sort() })}>{d}</button>; })}</span>
      <span className="adwk">{v.bands.map((_, i) => <span key={i} className="adn">{pick(i, 0, `Tranche ${i + 1}, début`)}<small>à</small>{pick(i, 1, `Tranche ${i + 1}, fin`)}{v.bands.length > 1 && <button type="button" className="ico" onClick={() => p.set(p.s.k, { ...v, bands: v.bands.filter((_x, n) => n !== i) })} aria-label={`Retirer la tranche ${i + 1}`}><Trash2 size={15} /></button>}</span>)}
        {v.bands.length < 3 && last <= 23 && <button type="button" className="btn sm2" onClick={() => p.set(p.s.k, { ...v, bands: [...v.bands, [last + 0.5, Math.min(last + 2.5, 24)]] })}><Plus size={14} />Ajouter une tranche</button>}</span>
    </Row>);
}

// ---------- opérateurs ----------
type Op = { id: string; l: string; host: string; port: number | string; transport: string; domain: string; proxy: string; backup: string; register: boolean; cidFormat: string };
export function Operators({ builtin, usage, ...p }: P & { builtin: string[]; usage: Record<string, number> }) {
  const list = valueOf(p.s, p.draft) as Op[]; const [cur, setCur] = useState(list[0]?.id);
  const o = list.find((x) => x.id === cur) ?? list[0];
  const up = (v: Partial<Op>) => p.set(p.s.k, list.map((x) => (x.id === o.id ? { ...x, ...v } : x)));
  const add = () => { const id = `op-${Math.random().toString(36).slice(2, 10)}`; let n = 1; while (list.some((x) => x.l === `Opérateur ${n}`)) n++; p.set(p.s.k, [...list, { id, l: `Opérateur ${n}`, host: '', port: 5060, transport: 'udp', domain: '', proxy: '', backup: '', register: true, cidFormat: 'national' }]); setCur(id); };
  const text = (k: 'l' | 'host' | 'domain' | 'proxy' | 'backup', l: string, q?: string) => <Lbl l={l} q={q}><input className="in" value={o[k]} onChange={(e) => up({ [k]: e.target.value })} aria-label={l} /></Lbl>;
  const used = usage[o.id] ?? 0;
  return (
    <LP narrow panelKey={o.id}
      tool={<><button className="btn" onClick={add}><Plus size={15} />Ajouter un opérateur</button>{resetOf(p) && <button className="btn ghost" onClick={resetOf(p)}><RotateCcw size={15} />Valeurs d’origine</button>}</>}
      list={list.map((x, i) => <LRow key={x.id} i={i} on={x.id === o.id} onClick={() => setCur(x.id)} icon={<Cable size={16} />} title={x.l} sub={x.host || 'Serveur saisi à chaque trunk'} mono={usage[x.id] ? `${usage[x.id]} trunk${usage[x.id] > 1 ? 's' : ''}` : null} />)}
      panel={<><LHead big={<span className="ni big"><Cable size={18} /></span>} kind="Opérateur" title={o.l}
        state={!builtin.includes(o.id) && <button className="btn sm2" disabled={used > 0} title={used ? 'Utilisé par un trunk' : undefined} onClick={() => p.set(p.s.k, list.filter((x) => x.id !== o.id))}><Trash2 size={14} />Supprimer</button>} />
        <div className="adf">
          {text('l', 'Nom')}{text('host', 'Serveur', 'Vide : à saisir pour chaque trunk')}
          <Lbl l="Port"><input className="in num" inputMode="numeric" value={o.port} onChange={(e) => up({ port: e.target.value === '' ? '' : Number(e.target.value.replace(/\D/g, '').slice(0, 5)) })} aria-label="Port" /></Lbl>
          <Lbl l="Transport"><select className="in" value={o.transport} onChange={(e) => up({ transport: e.target.value })} aria-label="Transport">{['udp', 'tcp', 'tls'].map((t) => <option key={t} value={t}>{t.toUpperCase()}</option>)}</select></Lbl>
          {text('domain', 'Domaine SIP')}{text('proxy', 'Proxy sortant')}{text('backup', 'Proxy de secours', 'Proposé dans Avancé, jamais posé tout seul')}
          <Lbl l="Numéro présenté"><select className="in" value={o.cidFormat} onChange={(e) => up({ cidFormat: e.target.value })} aria-label="Numéro présenté"><option value="national">0241…</option><option value="E164">33241…</option><option value="+E164">+33241…</option></select></Lbl>
          <Lbl l="Enregistrement auprès de l’opérateur"><Sw on={o.register} set={(v) => up({ register: v })} label="Enregistrement auprès de l’opérateur" /></Lbl>
        </div></>} />);
}

// ---------- réglages de départ des postes ----------
type PF = { k: string; l: string; t: 'sel' | 'bool' | 'int' | 'text' | 'wall'; o?: [string, string][]; min?: number; max?: number; q?: string };
export type PhoneCat = { groups: { k: string; l: string; brand?: string; f: PF[] }[]; blocked: { p: string; why: string }[]; maxRaw: number };
export function PhoneDefaults({ cat, ...p }: P & { cat: PhoneCat }) {
  const v = valueOf(p.s, p.draft) as { set: Record<string, string>; raw: { k: string; v: string }[] };
  const put = (k: string, x: string) => { const set = { ...v.set }; if (x) set[k] = x; else delete set[k]; p.set(p.s.k, { ...v, set }); };
  const raw = (r: typeof v.raw) => p.set(p.s.k, { ...v, raw: r });
  const why = (k: string) => cat.blocked.find((b) => k.toLowerCase().startsWith(b.p))?.why ?? null;
  const items = [...cat.groups.map((g) => ({ k: g.k, l: g.l, icon: <Phone size={14} />, n: g.f.filter((f) => v.set[f.k]).length, tag: g.brand ? <span className="adt">Yealink</span> : undefined, body: <>{g.f.filter((f) => f.t !== 'wall').map((f) => (
    <Row key={f.k} k={f.k} l={f.l} q={f.q} err={f.t === 'int' && v.set[f.k] ? numErr(v.set[f.k], f.min, f.max) : null}>
      {f.t === 'sel' || f.t === 'bool' ? <select className="in" value={v.set[f.k] ?? ''} onChange={(e) => put(f.k, e.target.value)} aria-label={f.l}><option value="">Valeur de Wazo</option>{(f.o ?? [['1', 'Oui'], ['0', 'Non']]).map(([x, l]) => <option key={x} value={x}>{l}</option>)}</select>
        : <input className="in" value={v.set[f.k] ?? ''} placeholder="Valeur de Wazo" onChange={(e) => put(f.k, e.target.value)} aria-label={f.l} />}
      {f.k === 'y_ring' && <RingPlay file={v.set.y_ring ?? ''} />}
    </Row>))}</> })),
  { k: 'raw', l: 'Paramètres bruts', icon: <Phone size={14} />, n: v.raw.length, tag: <span className="adt">Yealink</span>, body: <>
    {v.raw.map((r, i) => <div key={i} className="adkv"><input className="in mono" value={r.k} placeholder="features.dnd.allow" onChange={(e) => raw(v.raw.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)))} aria-label={`Paramètre ${i + 1}`} /><input className="in mono" value={r.v} placeholder="Valeur" onChange={(e) => raw(v.raw.map((x, j) => (j === i ? { ...x, v: e.target.value } : x)))} aria-label={`Valeur ${i + 1}`} />
      <button className="ico" onClick={() => raw(v.raw.filter((_, j) => j !== i))} aria-label={`Retirer le paramètre ${i + 1}`}><Trash2 size={15} /></button>{why(r.k) && <small className="ade">Interdit : {why(r.k)}</small>}</div>)}
    <button className="btn sm2" disabled={v.raw.length >= cat.maxRaw} onClick={() => raw([...v.raw, { k: '', v: '' }])}><Plus size={14} />Ajouter un paramètre</button></> }];
  return <section className="adb" data-k={p.s.k}><Row k={p.s.k} l={p.s.l} q={p.s.q} mod={p.s.k in p.draft} hit={p.hit} onReset={resetOf(p)}>{null}</Row><ThemeNav items={items} needle="" /></section>;
}

// ---------- codes de service ----------
export interface Code { id: string; k: string; l: string; code: string; more: boolean; enabled: boolean }
export function Codes({ list, draft, set, hit }: { list: Code[]; draft: Record<string, { code: string; enabled: boolean }>; set: (c: Code, v: { code: string; enabled: boolean }) => void; hit?: string | null }) {
  return <div className="adb adcodes">{list.map((c) => { const v = draft[c.id] ?? c; return (
    <Row key={c.id} k={c.id} l={c.l} mod={c.id in draft} hit={hit}>
      <span className="adn"><input className="in num" value={v.code} maxLength={9} onChange={(e) => set(c, { code: e.target.value.replace(/[^0-9*#]/g, ''), enabled: v.enabled })} aria-label={`Code : ${c.l}`} /><small>{c.more ? 'puis un numéro' : ''}</small></span>
      <Sw on={v.enabled} set={(x) => set(c, { code: v.code, enabled: x })} label={`${c.l} : actif`} />
    </Row>); })}</div>;
}

// ---------- serveur téléphonique ----------
export interface SrvOpt { k: string; l: string; t: 'int' | 'yn' | 'sel' | 'text' | 'dtmf'; unit?: string; min?: number; max?: number; o?: [string, string][]; d?: string; q?: string; v: string | null }
export interface SrvSec { k: string; l: string; q?: string; opts: SrvOpt[]; extra: { k: string; v: string; locked: string | null }[]; err?: string }
export type SrvDraft = Record<string, Record<string, string | null>>;
export function ServerSettings({ secs, draft, set, at, onAt, hit }: { secs: SrvSec[]; draft: SrvDraft; set: (sec: string, k: string, v: string | null | undefined) => void; at: string | null; onAt: (k: string) => void; hit?: string | null }) {
  const [nk, setNk] = useState(''); const [nv, setNv] = useState('');
  return <ThemeNav needle="" at={at} onAt={onAt} items={secs.map((s) => {
    const d = draft[s.k] ?? {}; const val = (k: string, v: string | null) => (k in d ? d[k] : v) ?? '';
    const put = (k: string, was: string | null, x: string) => set(s.k, k, x === (was ?? '') ? undefined : x === '' ? null : x);
    const added = Object.keys(d).filter((k) => d[k] !== null && !s.opts.some((o) => o.k === k) && !s.extra.some((e) => e.k === k));
    return { k: s.k, l: s.l, icon: <PlugZap size={14} />, n: Object.keys(d).length, body: s.err ? <p className="err">{s.err}</p> : <>
      {s.q && <p className="adw"><TriangleAlert size={15} />{s.q}</p>}
      {s.opts.map((o) => { const v = val(o.k, o.v); return (
        <Row key={o.k} k={`${s.k}.${o.k}`} l={o.l} q={o.q} hit={hit} mod={o.k in d} title={o.k} wide={o.k === 'emailbody'} onReset={v !== (o.d ?? '') ? () => put(o.k, o.v, o.d ?? '') : undefined} err={o.t === 'int' && v ? numErr(v, o.min, o.max) : null}>
          {o.t === 'yn' || o.t === 'sel' ? <select className="in" value={v} onChange={(e) => put(o.k, o.v, e.target.value)} aria-label={o.l}><option value="">Valeur d’Asterisk</option>{(o.o ?? [['yes', 'Oui'], ['no', 'Non']]).map(([x, l]) => <option key={x} value={x}>{l}</option>)}</select>
            : o.t === 'int' ? <NumField v={v} set={(x) => put(o.k, o.v, x)} min={o.min} max={o.max} unit={o.unit} label={o.l} />
            : o.k === 'emailbody' ? <textarea className="in" rows={6} value={v.replace(/\\n/g, '\n')} onChange={(e) => put(o.k, o.v, e.target.value.replace(/\n/g, '\\n'))} aria-label={o.l} />
            : <input className={`in ${o.t === 'dtmf' ? 'num' : ''}`} value={v} placeholder="Valeur d’Asterisk" onChange={(e) => put(o.k, o.v, e.target.value)} aria-label={o.l} />}
        </Row>); })}
      <h5 aria-level={3} className="adh">Autres paramètres</h5>
      {s.extra.filter((e) => d[e.k] !== null).map((e) => e.locked ? <div key={e.k} className="adkv lk" title={`Verrouillé : ${e.locked}`}><code>{e.k}</code><code>{e.v}</code><span className="ico"><Lock size={14} aria-label={`Verrouillé : ${e.locked}`} /></span></div>
        : <div key={e.k} className="adkv"><code>{e.k}</code><input className="in mono" value={val(e.k, e.v)} onChange={(x) => set(s.k, e.k, x.target.value === e.v ? undefined : x.target.value)} aria-label={e.k} /><button className="ico" onClick={() => set(s.k, e.k, null)} aria-label={`Retirer ${e.k}`}><Trash2 size={15} /></button></div>)}
      {s.extra.filter((e) => d[e.k] === null).map((e) => <div key={e.k} className="adkv del"><code>{e.k}</code><code>Retiré à l’enregistrement</code><button className="ico" onClick={() => set(s.k, e.k, undefined)} aria-label={`Garder ${e.k}`}><RotateCcw size={15} /></button></div>)}
      {added.map((k) => <div key={k} className="adkv"><code>{k}</code><input className="in mono" value={d[k] ?? ''} onChange={(x) => set(s.k, k, x.target.value)} aria-label={k} /><button className="ico" onClick={() => set(s.k, k, undefined)} aria-label={`Retirer ${k}`}><X size={15} /></button></div>)}
      <form className="adkv" onSubmit={(e) => { e.preventDefault(); if (!nk.trim() || !nv.trim()) return; set(s.k, nk.trim(), nv.trim()); setNk(''); setNv(''); }}>
        <input className="in mono" value={nk} placeholder="Paramètre Asterisk" onChange={(e) => setNk(e.target.value)} aria-label="Nouveau paramètre" /><input className="in mono" value={nv} placeholder="Valeur" onChange={(e) => setNv(e.target.value)} aria-label="Valeur du nouveau paramètre" />
        <button className="ico" type="submit" disabled={!nk.trim() || !nv.trim()} aria-label="Ajouter le paramètre"><Plus size={16} /></button></form></> };
  })} />;
}

// ---------- liaisons ----------
type Tested = { ok: boolean; msg: string; at?: string };
export function Links({ items, draft, set, hit, reload, say }: { items: Setting[]; draft: Draft; set: SetFn; hit?: string | null; reload: () => Promise<unknown>; say: (t: string) => void }) {
  const [t, setT] = useState<Record<string, Tested | 'run'>>({}); const [gen, setGen] = useState<string | null>(null); const [key, setKey] = useState(''); const [busy, setBusy] = useState(false); const [copied, setCopied] = useState(false);
  const test = (what: string) => { setT((x) => ({ ...x, [what]: 'run' })); api<Tested>('/admin/test', { method: 'POST', body: { what } }).then((r) => setT((x) => ({ ...x, [what]: r })), (e) => setT((x) => ({ ...x, [what]: { ok: false, msg: e.message } }))); };
  const make = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); try { const r = await api<{ key: string }>('/admin/synapse-key', { method: 'POST', body: { code: gen } }); setKey(r.key); setGen(null); await reload(); } catch (x: any) { say(x.message); } setBusy(false); };
  const card = (what: string, l: string, extra?: React.ReactNode) => { const r = t[what]; return (
    <section className="adb" key={what}><header className="adbh"><h3 aria-level={2}>{l}</h3>{r && r !== 'run' && <span className={`pill ${r.ok ? 'ok' : 'bad'}`}>{r.msg}{r.at ? ` : ${when(r.at)}` : ''}</span>}
      <button className="btn sm2" onClick={() => test(what)} disabled={r === 'run'}>{r === 'run' ? <Loader2 size={14} className="spin" /> : <PlugZap size={14} />}Tester</button></header>
      {items.filter((s) => s.k.startsWith(`${what}.`)).map((s) => <SettingRow key={s.k} s={s} draft={draft} set={set} hit={hit} />)}{extra}</section>); };
  return <div className="adlk">
    {card('synapse', 'Synapse', key ? <div className="alink" role="status"><span className="ni"><KeyRound size={17} /></span><div className="alt2"><b>Nouvelle clé, à poser dans Synapse</b><small>Elle ne sera plus affichée.</small><code className="mono">{key}</code></div>
      <button className={`btn ${copied ? 'ok2' : 'pri'}`} onClick={async () => { await navigator.clipboard.writeText(key).catch(() => null); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? 'Copié' : 'Copier'}</button><button className="ico" onClick={() => setKey('')} aria-label="Fermer"><X size={16} /></button></div>
      : gen === null ? <button className="btn sm2 adgen" onClick={() => setGen('')}><KeyRound size={14} />Générer une clé</button>
      : <form className="dcode adgen" onSubmit={make}><input className="in" autoFocus inputMode="numeric" maxLength={6} value={gen} onChange={(e) => setGen(e.target.value.replace(/\D/g, ''))} placeholder="Code" aria-label="Code de double authentification pour la nouvelle clé" /><button className="btn pri" disabled={busy || gen.length !== 6}>Remplacer la clé</button><button type="button" className="btn ghost" onClick={() => setGen(null)}>Annuler</button></form>)}
    {card('rps', 'Yealink RPS')}{card('discord', 'Discord')}</div>;
}

// ---------- état ----------
interface State { wazo: Tested; db: Tested & { mo?: number }; clients: number | null; accounts: number | null; since: string; server: { l: string; k: string; v: string }[] }
export function StateView() {
  const { data: d, error } = useApi<State>('/admin/state', { every: 30000 });
  if (!d) return error ? <p className="err">{error}</p> : <Wait />;
  const cards: [string, string, string, boolean | null][] = [['Wazo', d.wazo.msg, '', d.wazo.ok], ['Base de données', d.db.msg, d.db.mo !== undefined ? `${d.db.mo} Mo` : '', d.db.ok], ['Clients', String(d.clients ?? '?'), '', null], ['Comptes actifs', String(d.accounts ?? '?'), '', null], ['Telora en marche depuis', when(d.since), '', null]];
  return <><div className="adst">{cards.map(([l, v, s, ok]) => <div key={l} className="adsc"><small>{ok !== null && <span className={`dot ${ok ? 'ok' : 'fail'}`} />}{l}</small><b>{v}</b>{s && <small>{s}</small>}</div>)}</div>
    <section className="adb ad2"><header className="adbh"><h3 aria-level={2}>Fixé sur le serveur</h3></header>{d.server.map((x) => <Row key={x.k} k={x.k} l={x.l} q={`${x.k}, dans le fichier .env du serveur`}><code className="adv">{x.v}</code></Row>)}</section></>;
}
export const Wait = () => <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Chargement…</p>;

// ---------- journal ----------
interface Log { id: string; at: string; actorName: string; action: string; target: string | null; client: string | null; clientId: string | null; ip: string | null; ok: boolean; before: any; after: any }
const show = (v: any): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 'oui' : 'non') : String(v));
export function Journal() {
  const [q, setQ] = useState(''); const [failed, setFailed] = useState(false); const [rows, setRows] = useState<Log[] | null>(null); const [more, setMore] = useState(false); const [cur, setCur] = useState<string | null>(null); const [err, setErr] = useState('');
  const url = (before?: string) => `/audit/all?${new URLSearchParams({ ...(q.trim() ? { q: q.trim() } : {}), ...(failed ? { failed: '1' } : {}), ...(before ? { before } : {}) })}`;
  useEffect(() => { let on = true; const t = setTimeout(() => api<{ rows: Log[]; more: boolean }>(url()).then((r) => { if (on) { setRows(r.rows); setMore(r.more); setErr(''); } }, (e) => on && setErr(e.message)), q ? 300 : 0); return () => { on = false; clearTimeout(t); }; }, [q, failed]); // eslint-disable-line react-hooks/exhaustive-deps
  const next = () => api<{ rows: Log[]; more: boolean }>(url(rows?.at(-1)?.id)).then((r) => { setRows([...(rows ?? []), ...r.rows]); setMore(r.more); }, (e) => setErr(e.message));
  const c = rows?.find((r) => r.id === cur) ?? rows?.[0]; const flat = (x: any) => (x && typeof x === 'object' && !Array.isArray(x) ? x : x === null || x === undefined ? {} : { valeur: x });
  const keys = c ? [...new Set([...Object.keys(flat(c.before)), ...Object.keys(flat(c.after))])] : [];
  return <>{err && <p className="err">{err}</p>}<LP panelKey={c?.id ?? null}
    tool={<><LSearch value={q} onChange={setQ} placeholder="Personne, action, client, adresse IP" /><button className={`chip pick ${failed ? 'on' : ''}`} aria-pressed={failed} onClick={() => setFailed(!failed)}>Échecs seulement</button></>}
    list={!rows ? <Wait /> : <>{rows.map((r) => <LRow key={r.id} on={r.id === c?.id} onClick={() => setCur(r.id)} who={r.actorName} title={r.action} sub={[r.target, r.client].filter(Boolean).join(' · ') || r.actorName} mono={when(r.at).slice(0, 5) + when(r.at).slice(-6)} dot={r.ok ? undefined : 'fail'} />)}{!rows.length && <p className="mute lnone">{q || failed ? 'Rien ne correspond.' : 'Aucune action pour l’instant.'}</p>}{more && <button className="btn sm2 admore" onClick={next}>Plus ancien</button>}</>}
    panel={c ? <><LHead big={null} kind={when(c.at)} title={c.action} state={!c.ok && <span className="pill bad">Échec</span>} />
      <dl className="addl"><dt>Par</dt><dd>{c.actorName}</dd>{c.target && <><dt>Sur</dt><dd>{c.target}</dd></>}{c.client && <><dt>Client</dt><dd><a href={`/clients/${c.clientId}`}>{c.client}</a></dd></>}{c.ip && <><dt>Adresse IP</dt><dd className="mono">{c.ip}</dd></>}</dl>
      {keys.length > 0 && <div className="adtw"><table className="adtb"><thead><tr><th /><th>Avant</th><th>Après</th></tr></thead><tbody>{keys.map((k) => <tr key={k}><th>{k}</th><td>{show(flat(c.before)[k])}</td><td>{show(flat(c.after)[k])}</td></tr>)}</tbody></table></div>}</> : null} /></>;
}
