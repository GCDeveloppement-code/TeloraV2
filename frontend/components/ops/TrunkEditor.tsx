'use client';
// Fiche d'un trunk SIP, dans la page : « Trunk » (formulaire court du modèle d'opérateur),
// « Codecs » (ordre de préférence au glisser-déposer) et « Avancé » (les onglets de Wazo,
// remplis automatiquement : TrunkWazo).
// Rien de sensible ne revient du serveur : le mot de passe est « Défini ».
import { ask } from '@/components/Ask';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, GripVertical, Hash, KeyRound, Loader2, Network, Plus, RotateCcw, Save, Server, Settings2, Trash2, X } from '@/components/icons';
import { api } from '@/lib/api';
import { Lbl, useDrag } from './rk-ui';
import { Wazo, emptyOv, loadOv, sendOv, type Gen } from './TrunkWazo';

export const CODEC_L: Record<string, string> = { alaw: 'G.711 A-law', ulaw: 'G.711 u-law', g722: 'G.722', g729: 'G.729', opus: 'Opus', gsm: 'GSM', ilbc: 'iLBC', g726: 'G.726', speex: 'Speex' };
const fmt = (s: string) => { const d = (s || '').replace(/\D/g, ''); return d.length === 10 ? d.replace(/(\d{2})(?=\d)/g, '$1 ') : s || ''; };

export function freshTrunk(d: any, model: string) {
  const m = d.sip.models[model];
  return { id: null, model, label: '', username: '', authUser: '', password: '', number: '', callerId: '', host: m.host, port: String(m.port), transport: m.transport, domain: m.domain,
    proxy: m.proxy, proxy2: '', register: m.register, codecs: [...d.sip.base], cidFormat: m.cidFormat, context: '', templates: undefined, ov: emptyOv(), foreign: {}, hasPassword: false,
    status: null, sip: true, tab: 'gen', wz: 'trunk' };
}
export function loadTrunk(t: any) {
  const p = t.params ?? {};
  return { id: t.id, model: t.model, ...p, label: p.label ?? t.label, port: String(p.port ?? 5060), number: fmt(p.number ?? ''), callerId: fmt(p.callerId ?? ''), password: '', hasPassword: !!t.hasPassword,
    status: t.status, register: !!t.register, context: t.context ?? '', templates: t.templates, ov: loadOv(t.opts), foreign: t.foreign ?? {}, sip: t.sip, name: t.name ?? '', tab: 'gen', wz: 'trunk' };
}
const keep = (v: string, re: RegExp) => (v ?? '').replace(re, '');
// Corps envoyé au serveur (DTO strict) ; `pw` : avec le mot de passe saisi.
function bodyOf(f: any, pw: boolean) {
  const opts = sendOv(f.ov);
  return {
    model: f.model, label: keep(f.label.trim(), /[^\p{L}\p{N} ._'()+-]/gu).slice(0, 64), username: keep(f.username.trim(), /[^A-Za-z0-9._+-]/g).slice(0, 64), authUser: keep((f.authUser ?? '').trim(), /[^A-Za-z0-9._+-]/g).slice(0, 64),
    ...(pw && f.password ? { password: f.password } : {}), number: keep(f.number, /[^0-9+ .()-]/g).slice(0, 25), callerId: keep(f.callerId, /[^0-9+ .()-]/g).slice(0, 25),
    host: keep(f.host.trim(), /[^A-Za-z0-9.-]/g), port: Math.min(65535, Math.max(1, Number(f.port) || 5060)), transport: f.transport,
    domain: keep((f.domain ?? '').trim(), /[^A-Za-z0-9.-]/g), proxy: keep((f.proxy ?? '').trim(), /[^A-Za-z0-9.-]/g), proxy2: keep((f.proxy2 ?? '').trim(), /[^A-Za-z0-9.-]/g),
    register: !!f.register, codecs: f.codecs, cidFormat: f.cidFormat, ...(f.context ? { context: f.context } : {}), ...(f.templates ? { templates: f.templates } : {}),
    ...(pw && Object.keys(opts).length ? { opts } : {}),
  };
}

// ---------- fiche ----------
export function TrunkEd({ f, live, set, d, base, busy, close, save, del }: { f: any; live?: any; set: (f: any) => void; d: any; base: string; busy: string; close: () => void; save: (b: any) => void; del: () => void }) {
  const up = (p: any) => set({ ...f, ...p });
  // État lu en direct (relu pendant une reconnexion), pas celui figé à l'ouverture de la fiche.
  const st = live ? live.status : f.status; const recon = !!live?.recon;
  const M = d.sip.models;
  const pick = (m: string) => { const n = freshTrunk(d, m); set({ ...n, username: f.username, password: f.password, number: f.number, callerId: f.callerId, tab: f.tab }); };
  const pwOk = f.id ? true : f.model === 'orange' && !f.username.trim() ? true : f.password.length >= 8;
  const ok = f.sip && pwOk && f.codecs.length > 0 && (f.model === 'unyc' ? f.username.trim() && f.number.replace(/\D/g, '').length >= 3 : f.host.trim() && (!f.register || f.username.trim()));
  const tabs: [string, string][] = [['gen', 'Trunk'], ['codecs', 'Codecs'], ['adv', 'Avancé']];
  const ti = Math.max(0, tabs.findIndex(([k]) => k === f.tab));
  // Valeurs automatiques de ce trunk, recalculées par le serveur quand le formulaire change.
  const [gen, setGen] = useState<Gen | null>(null); const [genErr, setGenErr] = useState('');
  const seq = useRef(0); const pkey = JSON.stringify(bodyOf(f, false));
  useEffect(() => {
    if (!f.sip) return;
    const n = ++seq.current;
    const t = setTimeout(() => api(`${base}/trunks/apercu`, { method: 'POST', body: JSON.parse(pkey) }).then((r) => { if (n === seq.current) { setGen(r.gen); setGenErr(''); } }).catch((e) => { if (n === seq.current) setGenErr(e.message); }), 200);
    return () => clearTimeout(t);
  }, [pkey, base, f.sip]);
  // Quitter avec des changements non enregistrés demande confirmation.
  const sig = JSON.stringify({ b: bodyOf(f, true), m: f.model }); const first = useRef(sig);
  const leave = async () => { if (sig === first.current || await ask({ title: 'Quitter sans enregistrer ?', ok: 'Quitter', no: 'Rester' })) close(); };
  const top = useRef<HTMLElement>(null);
  useEffect(() => { top.current?.scrollIntoView({ block: 'nearest' }); }, []);
  const title = f.id ? f.label : 'Nouveau trunk';
  return (
    <section className="tk" ref={top} aria-label={title}>
      <div className="tk-h">
        <button className="ib" onClick={leave} aria-label="Retour aux trunks" title="Retour aux trunks"><ArrowLeft size={18} /></button>
        <span className="ni big"><Network size={20} /></span>
        <div className="tk-t"><h2>{title}</h2><span className="rk-sub"><span className="pk">{M[f.model]?.l ?? 'Autre'}</span>{f.id && f.register && <span className={`edst ${recon ? 'chg' : st?.registered ? '' : st == null ? 'na' : 'err'}`} role="status"><i />{recon ? 'Reconnexion…' : st == null ? 'Statut inconnu' : st.registered ? 'Enregistré' : 'Non enregistré'}</span>}</span></div>
        <div className="rk-tabs" role="tablist" aria-label="Parties du trunk" style={{ '--i': ti } as React.CSSProperties}>
          {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={f.tab === k} className={f.tab === k ? 'on' : ''} onClick={() => up({ tab: k })}>{l}</button>)}<i aria-hidden="true" />
        </div>
      </div>
      <div className="rk-pane tk-b" key={f.tab}>
        {!f.sip ? <p className="hint warn2">Trunk non SIP : il se règle dans Wazo</p>
          : f.tab === 'gen' ? <Simple f={f} up={up} d={d} pick={pick} />
          : f.tab === 'codecs' ? <Codecs f={f} up={up} d={d} />
          : <Wazo f={f} up={up} d={d} gen={gen} genErr={genErr} />}
      </div>
      <div className="tk-f">{f.id && <button className="btn dan2" disabled={!!busy} onClick={del}><Trash2 size={15} />Supprimer</button>}<span className="xsp" />
        <button className="btn pri" disabled={!ok || !!busy} onClick={() => save(bodyOf(f, true))}>{busy === 'save' ? <Loader2 size={15} className="spin" /> : <Save size={15} />}Enregistrer</button></div>
    </section>
  );
}

function Simple({ f, up, d, pick }: { f: any; up: (p: any) => void; d: any; pick: (m: string) => void }) {
  const m = f.model;
  // Ce que Telora met tout seul, pour ne pas avoir à ouvrir Avancé.
  const auto: [string, string][] = [['Serveur', f.host ? `${f.host}:${f.port}` : ''], ['Proxy sortant', f.proxy ?? ''], ['Transport', `transport-${f.transport}`], ['Contexte', f.context || d.sip.incalls[0] || ''],
    ['Codecs', f.codecs.map((c: string) => CODEC_L[c] ?? c).join(', ')], ['Enregistrement', f.register ? 'Oui' : 'Non']];
  return (<>
    {!f.id && <span className="seg rk-models" role="radiogroup" aria-label="Opérateur">{Object.keys(d.sip.models).map((k) => (
      <button key={k} role="radio" aria-checked={m === k} className={m === k ? 'on' : ''} onClick={() => pick(k)}>{d.sip.models[k].l}</button>))}</span>}
    <div className="tk-g" key={m}>
      <div className="tk-c"><h3 aria-level={2}><KeyRound size={16} />{m === 'orange' ? 'Serveur' : 'Compte SIP'}</h3>
        {m !== 'unyc' && <Lbl l="Serveur"><input className="in mono" value={f.host} onChange={(e) => up({ host: e.target.value.replace(/^sips?:/i, '').trim() })} placeholder="sip.operateur.fr" /></Lbl>}
        {m !== 'orange' && <>
          <Lbl l="Identifiant SIP"><input className="in mono" value={f.username} autoComplete="off" spellCheck={false} onChange={(e) => up({ username: e.target.value.trim() })} /></Lbl>
          <Lbl l="Mot de passe SIP"><input className="in" type="password" autoComplete="new-password" value={f.password} onChange={(e) => up({ password: e.target.value })} placeholder={f.hasPassword ? 'Défini' : ''} /></Lbl>
        </>}
      </div>
      <div className="tk-c"><h3 aria-level={2}><Hash size={16} />Numéros</h3>
        <Lbl l="Numéro du trunk"><input className="in mono" inputMode="tel" value={f.number} onChange={(e) => up({ number: e.target.value })} placeholder="02 00 00 00 00" /></Lbl>
        <Lbl l="Numéro présenté"><input className="in mono" inputMode="tel" value={f.callerId} onChange={(e) => up({ callerId: e.target.value })} placeholder={fmt(f.number) || 'Numéro du trunk'} /></Lbl>
      </div>
      <div className="tk-c tk-auto"><h3 aria-level={2}><Server size={16} />Rempli automatiquement<button type="button" className="btn sm2" onClick={() => up({ tab: 'adv' })}><Settings2 size={14} />Avancé</button></h3>
        <dl>{auto.filter(([, v]) => v).map(([l, v]) => <div key={l}><dt>{l}</dt><dd className="mono">{v}</dd></div>)}</dl>
      </div>
    </div>
  </>);
}

function Codecs({ f, up, d }: { f: any; up: (p: any) => void; d: any }) {
  const drag = useDrag<string>(f.codecs, (l) => up({ codecs: l }));
  const free = (d.sip.codecs as string[]).filter((c) => !f.codecs.includes(c));
  const move = (c: string, by: number) => { const l = [...f.codecs]; const i = l.indexOf(c); const j = i + by; if (j < 0 || j >= l.length) return; l.splice(i, 1); l.splice(j, 0, c); up({ codecs: l }); };
  return (
    <div className="tk-c tk-cod">
      <h3 aria-level={2}>Ordre de préférence</h3>
      <div className="rk-ord rk-cod">{f.codecs.map((c: string, i: number) => { const { cls, ...dp } = drag(c); return (
        <div key={c} className={`rk-it ${cls}`} {...dp} tabIndex={0} aria-label={`${CODEC_L[c] ?? c}, position ${i + 1}`}
          onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); move(c, e.key === 'ArrowUp' ? -1 : 1); } }}>
          <GripVertical size={14} /><span className="rk-n">{i + 1}</span><b>{CODEC_L[c] ?? c}</b><code className="rk-key">{c}</code>
          <button className="ib" disabled={f.codecs.length === 1} onClick={() => up({ codecs: f.codecs.filter((x: string) => x !== c) })} aria-label={`Retirer ${CODEC_L[c] ?? c}`}><X size={14} /></button></div>); })}</div>
      {free.length > 0 && <div className="rk-add2"><span className="rk-chips">{free.map((c) => (
        <button key={c} type="button" className="chip pick" onClick={() => up({ codecs: [...f.codecs, c] })}><Plus size={12} />{CODEC_L[c] ?? c}</button>))}</span></div>}
      {f.codecs.join() !== d.sip.base.join() && <button className="btn sm2 rk-reset" onClick={() => up({ codecs: [...d.sip.base] })}><RotateCcw size={14} />Codecs de base</button>}
    </div>
  );
}
