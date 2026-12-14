'use client';
// Raccordement opérateur d'un client (équipes GC) : trunks SIP, sorties et
// leurs motifs, autorisations à risque, test de bout en bout. Données lues et
// écrites en direct dans Wazo par /clients/:id/raccordement.
import './raccordement.css';
import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, FlaskConical, GripVertical, HelpCircle, Loader2, Lock, Network, Plus, RefreshCw, Route, Save, ShieldAlert,
  Trash2, Users, Wrench, X, XCircle,
} from 'lucide-react';
import { api } from '@/lib/api';

type Tr = any; type Oc = any;
const MODELS: Record<string, { l: string; register: boolean; cidFormat: string }> = {
  unyc: { l: 'UNYC', register: true, cidFormat: 'national' }, orange: { l: 'Orange', register: false, cidFormat: '+E164' }, generic: { l: 'Autre', register: true, cidFormat: 'national' },
};
const CODECS: [string, string][] = [['alaw', 'G.711 A'], ['ulaw', 'G.711 µ'], ['g722', 'G.722'], ['g729', 'G.729'], ['opus', 'Opus']];
const CIDF: [string, string][] = [['national', '02…'], ['+E164', '+33…'], ['E164', '33…']];
const SECS: [string, string][] = [['endpoint', 'Endpoint'], ['aor', 'AOR'], ['registration', 'Registration'], ['identify', 'Identify']];
const digits = (s: string) => (s || '').replace(/\D/g, '');
const fmt = (s: string) => { const d = digits(s); return d.length === 10 ? d.replace(/(\d{2})(?=\d)/g, '$1 ') : s; };

function Q({ t }: { t: string }) { return <span className="rk-q" title={t} aria-label={t} tabIndex={0}><HelpCircle size={13} /></span>; }
function Sw({ on, set, label, disabled }: { on: boolean; set: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" className={`swo ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => set(!on)}><i /></button>;
}
function Dot({ t }: { t: Tr }) {
  const k = !t.register ? '' : t.status === null ? '' : t.status.registered ? 'ok' : 'off';
  const l = !t.register ? 'Sans enregistrement' : t.status === null ? 'Statut inconnu' : t.status.registered ? 'Enregistré' : 'Non enregistré';
  return <span className={`rk-dot ${k}`} title={l} aria-label={l} />;
}
// Liste réordonnable au glisser-déposer.
function useDrag(list: number[], onMove: (l: number[]) => void) {
  const [src, setSrc] = useState<number | null>(null); const [hot, setHot] = useState<number | null>(null);
  const props = (id: number) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => { setSrc(id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(id)); },
    onDragEnd: () => { setSrc(null); setHot(null); },
    onDragOver: (e: React.DragEvent) => { if (src !== null && src !== id) { e.preventDefault(); setHot(id); } },
    onDragLeave: () => setHot((h) => (h === id ? null : h)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (src === null || src === id) return; const l = list.filter((x) => x !== src); l.splice(l.indexOf(id), 0, src); setSrc(null); setHot(null); onMove(l); },
    cls: `${src === id ? 'dg-src' : ''} ${hot === id ? 'dz-hot' : ''}`,
  });
  return props;
}

export function Raccordement({ id, say }: { id: string; say: (t: string) => void }) {
  const base = `/clients/${id}/raccordement`;
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [ed, setEd] = useState<{ k: 'trunk' | 'out'; f: any } | null>(null);
  const [num, setNum] = useState('');
  const [res, setRes] = useState<any>(null);
  const [why, setWhy] = useState<{ kind: string; text: string } | null>(null);

  const load = useCallback(() => api(base).then((r) => { setD(r); setErr(''); }).catch((e) => setErr(e.message)), [base]);
  useEffect(() => { load(); }, [load]);

  async function run(k: string, ok: string, fn: () => Promise<any>, close = false) {
    setBusy(k);
    // Un ancien résultat de test ne vaut plus après une modification.
    if (k !== 'test' && k !== 'fix') setRes(null);
    try { const r = await fn(); if (r?.trunks) setD(r); if (close) setEd(null); say(ok); return r; }
    catch (e: any) { say(`Échec : ${e.message}`); }
    finally { setBusy(''); }
  }
  const test = () => run('test', 'Test terminé', async () => { const r = await api(`${base}/test`, { method: 'POST', body: num ? { number: num } : {} }); setRes(r); return null; });
  const repair = () => run('fix', 'Réparé', async () => { const r = await api(`${base}/reparer`, { method: 'POST', body: {} }); await test(); return r; });

  if (err) return <p className="err">{err}</p>;
  if (!d) return <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture dans Wazo…</p>;
  const T = new Map<number, Tr>(d.trunks.map((t: Tr) => [t.id, t]));

  const newTrunk = () => setEd({ k: 'trunk', f: { id: null, label: 'UNYC', model: 'unyc', host: '', port: 5060, transport: 'udp', username: '', authUser: '', password: '', register: true, callerId: fmt(d.mainNumber), codecs: ['alaw'], cidFormat: 'national', fromUser: false, fromDomain: '', expert: { endpoint: '', aor: '', registration: '', identify: '' }, hasPassword: false, x: false } });
  const editTrunk = (t: Tr) => setEd({ k: 'trunk', f: { ...t, password: '', callerId: fmt(t.callerId), x: false, expert: { endpoint: '', aor: '', registration: '', identify: '', ...t.expert } } });
  const newOut = () => setEd({ k: 'out', f: { id: null, name: d.outcalls.length ? '' : 'Sortie principale', enabled: true, presets: d.presets.filter((p: any) => p.def).map((p: any) => p.k), outPrefix: '', custom: [], callerId: fmt(d.mainNumber), trunkIds: d.trunks.slice(0, 1).map((t: Tr) => t.id), x: false } });
  const editOut = (o: Oc) => setEd({ k: 'out', f: { ...o, custom: o.custom.map((p: any) => ({ exten: p.exten, strip: p.strip, ext: p.ext })), x: o.custom.length > 0 } });
  const order = (o: Oc, ids: number[]) => run('ord', 'Ordre des trunks enregistré', () => api(`${base}/sorties/${o.id}/trunks`, { method: 'PUT', body: { trunkIds: ids } }));

  return (
    <div className={`rk ${ed ? 'open' : ''}`}>
      <div className="rk-bar">
        <input className="in rk-num mono" value={num} onChange={(e) => setNum(e.target.value)} placeholder="06 12 34 56 78" aria-label="Numéro à tester" onKeyDown={(e) => e.key === 'Enter' && test()} />
        <button className="btn pri sm2" disabled={!!busy} onClick={test}>{busy === 'test' ? <Loader2 size={14} className="spin" /> : <FlaskConical size={14} />}Tester</button>
        <span className="xsp" />
        <button className="btn ghost sm2" onClick={() => load()} aria-label="Relire dans Wazo"><RefreshCw size={14} />Relire</button>
      </div>
      {d.statusErr && <p className="hint warn2">{d.statusErr}</p>}

      {res && (
        <div className={`rk-res ${res.ok ? 'ok' : 'bad'}`} role="status">
          <h3>{res.ok ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}{res.ok ? 'Prêt à appeler' : `${res.steps.filter((s: any) => s.s === 'bad').length} problème(s)`}
            {res.fixable && <button className="btn sm2" disabled={!!busy} onClick={repair}>{busy === 'fix' ? <Loader2 size={14} className="spin" /> : <Wrench size={14} />}Réparer</button>}
            <button className="ib" onClick={() => setRes(null)} aria-label="Fermer"><X size={14} /></button></h3>
          {res.steps.map((s: any, i: number) => (
            <div key={i} className={`rk-l ${s.s}`} style={{ animationDelay: `${i * 0.04}s` }}>
              {s.s === 'ok' ? <CheckCircle2 size={15} /> : s.s === 'warn' ? <AlertTriangle size={15} /> : <XCircle size={15} />}<span>{s.l}</span>{s.d && <Q t={s.d} />}</div>))}
        </div>)}

      <div className="rk-cols">
        <section>
          {(!d.ctx.out || !d.ctx.included) && (
            <div className="node t-sec wide" style={{ marginBottom: 18 }}><span className="ni"><AlertTriangle size={17} /></span>
              <span className="nt"><b>{d.ctx.out ? 'Contexte sortant non relié' : 'Pas de contexte sortant'}</b></span>
              <button className="btn sm2" disabled={!!busy} onClick={repair}><Wrench size={14} />Réparer</button></div>)}
          {d.outcalls.map((o: Oc) => <OutFlow key={o.id} o={o} T={T} ctx={d.ctx.internal} onOpen={() => editOut(o)} onOpenTrunk={editTrunk} onOrder={(ids) => order(o, ids)} />)}
          <button className="node rk-add" onClick={newOut}><Plus size={16} />Sortie</button>
        </section>

        <section>
          <h3 className="sub3" style={{ marginTop: 0 }}>Trunks</h3>
          <div className="rk-trk">
            {d.trunks.map((t: Tr) => (
              <button key={t.id} className={`node ${t.outcalls.length ? 't-call' : 't-ext'}`} onClick={() => editTrunk(t)}>
                <span className="ni"><Network size={16} /></span>
                <span className="nt"><span className="pk">{MODELS[t.model]?.l ?? 'Autre'}</span><b>{t.label}</b><small className="mono">{t.host ? `${t.host}:${t.port}` : 'Non SIP'}</small></span><Dot t={t} /></button>))}
            <button className="node rk-add" onClick={newTrunk}><Plus size={16} />Trunk</button>
          </div>

          <h3 className="sub3">Autorisations <Q t="Bloqués par défaut contre la fraude. Chaque activation est tracée avec sa raison." /></h3>
          <div className="rk-allow">
            {([['premium', 'Numéros surtaxés'], ['world', 'International hors Europe']] as const).map(([k, l]) => {
              const a = d.allow[k];
              return (<div key={k}>
                <div className={`node t-sec permN ${a ? 'on' : ''}`}><span className="ni"><ShieldAlert size={15} /></span>
                  <span className="nt"><b>{l}</b><small>{a ? `${a.by}, ${new Date(a.at).toLocaleDateString('fr-FR')}` : 'Bloqué'}</small></span>{a && <Q t={a.reason} />}
                  <Sw on={!!a || why?.kind === k} label={l} disabled={!!busy} set={(v) => {
                    if (v) setWhy({ kind: k, text: '' });
                    else if (why?.kind === k) setWhy(null);
                    else if (confirm(`Bloquer à nouveau : ${l} ? Les motifs concernés seront retirés des sorties.`)) run(k, 'Autorisation retirée', () => api(`${base}/autorisations/${k}`, { method: 'PUT', body: { enabled: false } }));
                  }} /></div>
                {why?.kind === k && !a && (
                  <div className="rk-why"><input className="in" autoFocus value={why.text} onChange={(e) => setWhy({ kind: k, text: e.target.value })} placeholder="Raison" aria-label="Raison de l’autorisation" maxLength={300} />
                    <button className="btn pri sm2" disabled={why.text.trim().length < 10 || !!busy} onClick={() => run(k, 'Autorisation activée', () => api(`${base}/autorisations/${k}`, { method: 'PUT', body: { enabled: true, reason: why.text.trim() } })).then(() => setWhy(null))}>Activer</button></div>)}
              </div>);
            })}
          </div>
        </section>
      </div>

      {ed?.k === 'trunk' && <TrunkEd f={ed.f} set={(f) => setEd({ k: 'trunk', f })} busy={busy} close={() => setEd(null)}
        save={(b) => run('save', ed.f.id ? 'Trunk enregistré' : 'Trunk créé', () => api(ed.f.id ? `${base}/trunks/${ed.f.id}` : `${base}/trunks`, { method: ed.f.id ? 'PUT' : 'POST', body: b }), true)}
        del={() => confirm(`Supprimer le trunk ${ed.f.label} ?`) && run('del', 'Trunk supprimé', () => api(`${base}/trunks/${ed.f.id}`, { method: 'DELETE' }), true)} />}
      {ed?.k === 'out' && <OutEd f={ed.f} set={(f) => setEd({ k: 'out', f })} d={d} busy={busy} close={() => setEd(null)}
        save={(b) => run('save', ed.f.id ? 'Sortie enregistrée' : 'Sortie créée', () => api(ed.f.id ? `${base}/sorties/${ed.f.id}` : `${base}/sorties`, { method: ed.f.id ? 'PUT' : 'POST', body: b }), true)}
        del={() => confirm(`Supprimer la sortie ${ed.f.name} ?`) && run('del', 'Sortie supprimée', () => api(`${base}/sorties/${ed.f.id}`, { method: 'DELETE' }), true)} />}
    </div>
  );
}

// Schéma d'une sortie : postes, sortie, trunks dans l'ordre (glisser pour réordonner).
function OutFlow({ o, T, ctx, onOpen, onOpenTrunk, onOrder }: { o: Oc; T: Map<number, Tr>; ctx: string | null; onOpen: () => void; onOpenTrunk: (t: Tr) => void; onOrder: (ids: number[]) => void }) {
  const drag = useDrag(o.trunks, onOrder);
  const chips = [...o.presets.map((k: string) => ({ urg: 'Urgences', fr: 'France', free: '080x', eu: 'Europe', prem: 'Surtaxés', world: 'Monde' } as any)[k] ?? k), ...o.custom.map((p: any) => p.exten)];
  return (
    <div className="flow rk-flow">
      <div className="node t-user"><span className="ni"><Users size={17} /></span><span className="nt"><span className="pk">Postes du client</span><b>Appel vers l’extérieur</b>{ctx && <small className="mono">{ctx}</small>}</span></div><span className="vw" />
      <button className={`node t-route wide ${o.enabled ? '' : 'off2'}`} onClick={onOpen}>
        <span className="ni"><Route size={17} /></span>
        <span className="nt"><span className="pk">{o.enabled ? 'Sortie' : 'Sortie désactivée'}{o.callerId ? ` · ${o.callerId}` : ''}</span><b>{o.name}</b>
          <span className="chips">{chips.slice(0, 8).map((c: string, i: number) => <span className="chip mono" key={i}>{c}</span>)}{chips.length > 8 && <span className="chip">+{chips.length - 8}</span>}</span></span>
        {!o.emergency && <span title="Urgences absentes"><AlertTriangle size={16} color="var(--warn)" /></span>}
      </button>
      <div className="fork">
        {o.trunks.length === 0 ? <div className="branch"><span className="vw" /><span className="node t-sec rk-warn"><span className="ni"><XCircle size={16} /></span><span className="nt"><b>Aucun trunk</b></span></span></div>
          : o.trunks.map((tid: number, i: number) => { const t = T.get(tid); const p = drag(tid); const { cls, ...dp } = p; return (
            <div className={`branch ${cls}`} key={tid} {...dp}>
              <span className="bl">{i === 0 ? 'Principal' : `Secours ${o.trunks.length > 2 ? i : ''}`.trim()}</span><span className="vw" />
              <button className={`node ${i === 0 ? 't-call' : 't-ext'}`} onClick={() => t && onOpenTrunk(t)}><span className="ni"><GripVertical size={15} /></span>
                <span className="nt"><b>{t?.label ?? `Trunk ${tid}`}</b>{t?.host && <small className="mono">{t.host}</small>}</span>{t && <Dot t={t} />}</button></div>); })}
      </div>
    </div>
  );
}

function Ed({ icon, title, sub, close, children, foot }: { icon: React.ReactNode; title: string; sub?: React.ReactNode; close: () => void; children: React.ReactNode; foot: React.ReactNode }) {
  return (
    <div className="edw" role="dialog" aria-label={title}>
      <div className="edp">
        <div className="edh"><span className="ni big">{icon}</span><div className="edtt"><h2>{title}</h2>{sub}</div><button className="ib" onClick={close} aria-label="Fermer"><X size={16} /></button></div>
        <div className="edb">{children}</div>
        <div className="edf"><div className="edfr">{foot}</div></div>
      </div>
    </div>
  );
}
const Lbl = ({ l, q, children }: { l: string; q?: string; children: React.ReactNode }) => <label className="rk-lbl"><span>{l}{q && <Q t={q} />}</span>{children}</label>;

function TrunkEd({ f, set, busy, close, save, del }: { f: any; set: (f: any) => void; busy: string; close: () => void; save: (b: any) => void; del: () => void }) {
  const up = (p: any) => set({ ...f, ...p });
  const pick = (m: string) => up({ model: m, ...(f.id ? {} : { register: MODELS[m].register, cidFormat: MODELS[m].cidFormat, label: f.label || MODELS[m].l }) });
  const body = () => ({ label: f.label.trim(), model: f.model, host: f.host.trim(), port: Number(f.port), transport: f.transport, username: f.username.trim(), authUser: f.authUser?.trim() ?? '',
    password: f.password, register: f.register, callerId: f.callerId, codecs: f.codecs, cidFormat: f.cidFormat, fromUser: f.fromUser, fromDomain: f.fromDomain?.trim() ?? '', expert: f.expert });
  const ok = f.label.trim().length >= 2 && f.host.trim() && f.codecs.length && (!f.register || f.username.trim()) && (f.id || !f.username.trim() || f.password.length >= 8);
  return (
    <Ed icon={<Network size={20} />} title={f.id ? f.label : 'Nouveau trunk'} close={close}
      sub={f.id && f.register ? <span className={`edst ${f.status?.registered ? '' : 'err'}`}><i />{f.status === null ? 'Statut inconnu' : f.status.registered ? 'Enregistré' : 'Non enregistré'}</span> : undefined}
      foot={<>{f.id && <button className="btn dan2" disabled={!!busy} onClick={del}><Trash2 size={15} />Supprimer</button>}<span className="xsp" />
        <button className="btn pri" disabled={!ok || !!busy} onClick={() => save(body())}>{busy === 'save' ? <Loader2 size={15} className="spin" /> : <Save size={15} />}Enregistrer</button></>}>
      <div className="eds"><h3>Opérateur</h3>
        <span className="seg" style={{ marginBottom: 12 }}>{Object.entries(MODELS).map(([k, m]) => <button key={k} className={f.model === k ? 'on' : ''} onClick={() => pick(k)}>{m.l}</button>)}</span>
        <Lbl l="Nom"><input className="in" value={f.label} maxLength={64} onChange={(e) => up({ label: e.target.value })} /></Lbl>
        <div className="rk-two">
          <Lbl l="Serveur"><input className="in mono" value={f.host} onChange={(e) => up({ host: e.target.value.replace(/^sips?:/i, '').trim() })} placeholder="sip.operateur.fr" /></Lbl>
          <Lbl l="Port"><input className="in mono" inputMode="numeric" value={f.port} onChange={(e) => up({ port: e.target.value.replace(/\D/g, '').slice(0, 5) })} /></Lbl>
        </div>
        <Lbl l="Transport"><span className="seg">{['udp', 'tcp', 'tls'].map((t) => <button key={t} className={f.transport === t ? 'on' : ''} onClick={() => up({ transport: t, port: t === 'tls' && Number(f.port) === 5060 ? 5061 : t !== 'tls' && Number(f.port) === 5061 ? 5060 : f.port })}>{t.toUpperCase()}</button>)}</span></Lbl>
      </div>
      <div className="eds"><h3>Compte</h3>
        <div className="vor"><span className="vol"><b>Enregistrement</b></span><Sw on={f.register} set={(v) => up({ register: v })} label="Enregistrement" /></div>
        <Lbl l="Identifiant"><input className="in mono" value={f.username} autoComplete="off" onChange={(e) => up({ username: e.target.value.trim() })} /></Lbl>
        <Lbl l="Mot de passe"><input className="in" type="password" autoComplete="new-password" value={f.password} onChange={(e) => up({ password: e.target.value })} placeholder={f.hasPassword ? 'Défini' : ''} /></Lbl>
      </div>
      <div className="eds"><h3>Appels</h3>
        <Lbl l="Numéro principal"><input className="in mono" value={f.callerId} onChange={(e) => up({ callerId: e.target.value })} placeholder="02 41 00 00 00" /></Lbl>
        <Lbl l="Format du numéro présenté" q="Format attendu par l’opérateur pour le numéro présenté"><span className="seg">{CIDF.map(([k, l]) => <button key={k} className={f.cidFormat === k ? 'on' : ''} onClick={() => up({ cidFormat: k })}>{l}</button>)}</span></Lbl>
        <Lbl l="Codecs"><span className="rk-chips">{CODECS.map(([k, l]) => <button key={k} type="button" className={`chip pick ${f.codecs.includes(k) ? 'on' : ''}`} aria-pressed={f.codecs.includes(k)}
          onClick={() => up({ codecs: f.codecs.includes(k) ? f.codecs.filter((c: string) => c !== k) : [...f.codecs, k] })}>{l}</button>)}</span></Lbl>
      </div>
      <div className="eds"><div className="vor"><span className="vol"><b>Mode expert</b></span><Sw on={f.x} set={(v) => up({ x: v })} label="Mode expert" /></div>
        {f.x && (<>
          <Lbl l="Identifiant d’authentification"><input className="in mono" value={f.authUser ?? ''} onChange={(e) => up({ authUser: e.target.value.trim() })} placeholder={f.username} /></Lbl>
          <Lbl l="Domaine SIP"><input className="in mono" value={f.fromDomain ?? ''} onChange={(e) => up({ fromDomain: e.target.value.trim() })} placeholder={f.host} /></Lbl>
          <div className="vor"><span className="vol"><b>Identifiant dans l’en-tête From</b></span><Sw on={f.fromUser} set={(v) => up({ fromUser: v })} label="Identifiant dans From" /></div>
          {SECS.map(([k, l]) => <Lbl key={k} l={l} q="Une option par ligne : clé = valeur"><textarea className="in rk-ta" spellCheck={false} value={f.expert[k] ?? ''} onChange={(e) => up({ expert: { ...f.expert, [k]: e.target.value } })} /></Lbl>)}
        </>)}
      </div>
    </Ed>
  );
}

function OutEd({ f, set, d, busy, close, save, del }: { f: any; set: (f: any) => void; d: any; busy: string; close: () => void; save: (b: any) => void; del: () => void }) {
  const up = (p: any) => set({ ...f, ...p });
  const drag = useDrag(f.trunkIds, (l) => up({ trunkIds: l }));
  const T = new Map<number, Tr>(d.trunks.map((t: Tr) => [t.id, t]));
  const free = d.trunks.filter((t: Tr) => !f.trunkIds.includes(t.id));
  const hasUrg = !f.id ? !d.outcalls.some((o: Oc) => o.emergency) : f.emergency;
  const body = () => ({ name: f.name.trim(), enabled: f.enabled, presets: f.presets.filter((k: string) => k !== 'urg'), outPrefix: f.outPrefix, callerId: f.callerId,
    trunkIds: f.trunkIds, custom: f.custom.filter((p: any) => p.exten.trim()).map((p: any) => ({ exten: p.exten.trim(), strip: Number(p.strip) || 0, ext: digits(p.ext) })) });
  return (
    <Ed icon={<Route size={20} />} title={f.id ? f.name : 'Nouvelle sortie'} close={close}
      foot={<>{f.id && <button className="btn dan2" disabled={!!busy} onClick={del}><Trash2 size={15} />Supprimer</button>}<span className="xsp" />
        <button className="btn pri" disabled={f.name.trim().length < 2 || !!busy} onClick={() => save(body())}>{busy === 'save' ? <Loader2 size={15} className="spin" /> : <Save size={15} />}Enregistrer</button></>}>
      <div className="eds">
        <Lbl l="Nom"><input className="in" value={f.name} maxLength={64} onChange={(e) => up({ name: e.target.value })} /></Lbl>
        <div className="vor"><span className="vol"><b>Active</b></span><Sw on={f.enabled} set={(v) => up({ enabled: v })} label="Sortie active" /></div>
        <Lbl l="Numéro présenté"><input className="in mono" value={f.callerId} onChange={(e) => up({ callerId: e.target.value })} placeholder="02 41 00 00 00" /></Lbl>
      </div>
      <div className="eds"><h3>Numéros autorisés</h3>
        <span className="rk-chips">{d.presets.map((p: any) => {
          const forced = p.forced; const locked = p.risk && !d.allow[p.risk]; const on = forced ? hasUrg : f.presets.includes(p.k);
          return <button key={p.k} type="button" className={`chip pick ${on ? 'on' : ''} ${p.risk ? 'risk' : ''}`} aria-pressed={on} disabled={forced || (locked && !on)} title={p.d}
            onClick={() => up({ presets: on ? f.presets.filter((k: string) => k !== p.k) : [...f.presets, p.k] })}>{locked && <Lock size={12} />}{p.l}</button>;
        })}</span>
        <Lbl l="Préfixe de sortie" q="Chiffre composé avant le numéro, retiré avant l’envoi à l’opérateur. Jamais sur les urgences."><span className="seg">{d.outPrefixes.map((p: string) => <button key={p || 'none'} className={f.outPrefix === p ? 'on' : ''} onClick={() => up({ outPrefix: p })}>{p || 'Aucun'}</button>)}</span></Lbl>
      </div>
      <div className="eds"><h3>Trunks</h3>
        <div className="rk-ord">{f.trunkIds.map((tid: number, i: number) => { const t = T.get(tid); const { cls, ...dp } = drag(tid); return (
          <div key={tid} className={`rk-it ${cls}`} {...dp}><GripVertical size={14} /><small>{i === 0 ? 'Principal' : 'Secours'}</small><b>{t?.label ?? `Trunk ${tid}`}</b>{t && <Dot t={t} />}
            <button className="ib" onClick={() => up({ trunkIds: f.trunkIds.filter((x: number) => x !== tid) })} aria-label="Retirer"><X size={14} /></button></div>); })}</div>
        {free.length > 0 && <select className="in" style={{ marginTop: 8 }} value="" onChange={(e) => e.target.value && up({ trunkIds: [...f.trunkIds, Number(e.target.value)] })} aria-label="Ajouter un trunk">
          <option value="">Ajouter un trunk</option>{free.map((t: Tr) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>}
      </div>
      <div className="eds"><div className="vor"><span className="vol"><b>Motifs personnalisés</b></span><Sw on={f.x} set={(v) => up({ x: v })} label="Motifs personnalisés" /></div>
        {f.x && (<>
          <div className="rk-pat"><small className="mute">Motif<Q t="_ puis X (0-9), Z (1-9), N (2-9), [1-5], . (un ou plus)" /></small><small className="mute">Retirer</small><small className="mute">Ajouter</small><span /></div>
          {f.custom.map((p: any, i: number) => (
            <div className="rk-pat" key={i}>
              <input className="in" value={p.exten} placeholder="_0[1-7]XXXXXXXX" aria-label="Motif" onChange={(e) => up({ custom: f.custom.map((x: any, j: number) => (j === i ? { ...x, exten: e.target.value.trim() } : x)) })} />
              <input className="in" inputMode="numeric" value={p.strip} aria-label="Chiffres retirés" onChange={(e) => up({ custom: f.custom.map((x: any, j: number) => (j === i ? { ...x, strip: e.target.value.replace(/\D/g, '').slice(0, 2) } : x)) })} />
              <input className="in" inputMode="numeric" value={p.ext} aria-label="Préfixe ajouté" onChange={(e) => up({ custom: f.custom.map((x: any, j: number) => (j === i ? { ...x, ext: digits(e.target.value).slice(0, 8) } : x)) })} />
              <button className="ib dan" onClick={() => up({ custom: f.custom.filter((_: any, j: number) => j !== i) })} aria-label="Retirer le motif"><Trash2 size={14} /></button></div>))}
          <button className="btn sm2" onClick={() => up({ custom: [...f.custom, { exten: '', strip: 0, ext: '' }] })}><Plus size={14} />Motif</button>
        </>)}
      </div>
    </Ed>
  );
}
