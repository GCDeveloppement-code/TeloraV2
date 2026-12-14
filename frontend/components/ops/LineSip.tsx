'use client';
// Avancé d'une ligne SIP (comptes GC), comme les onglets « Advanced » et
// « Security » d'une extension Yeastar : réglages par thème, codecs au
// glisser-déposer, options PJSIP libres (liste blanche). Valeurs du modèle de la
// ligne en grisé ; une valeur vide reprend celle du modèle.
import { useEffect, useState } from 'react';
import { AudioLines, Braces, ChevronDown, GripVertical, Loader2, Lock, MonitorSmartphone, Network, Plus, RotateCcw, Save, Search, Shield, Shuffle, Timer, Trash2, UserRound, X } from 'lucide-react';
import { api } from '@/lib/api';
import { Ed, Lbl, useDrag } from './rk-ui';
import { CODEC_L } from './TrunkEditor';
import './raccordement.css';
import './postes-settings.css';

type S = 'endpoint' | 'aor';
type Row = { k: string; v: string };
type Fd = { s: S; k: string; l: string; t: 'text' | 'int' | 'bool' | 'sel'; o?: string[]; q?: string };
type Ic = React.ComponentType<{ size?: number }>;
const E = (k: string, l: string, t: Fd['t'] = 'bool', o?: string[], q?: string): Fd => ({ s: 'endpoint', k, l, t, o, q });
const A = (k: string, l: string, t: Fd['t'] = 'int', q?: string): Fd => ({ s: 'aor', k, l, t, q });
const THEMES: { k: string; l: string; i: Ic; f: Fd[] }[] = [
  { k: 'med', l: 'Média et DTMF', i: AudioLines, f: [E('dtmf_mode', 'Mode DTMF', 'sel', ['rfc4733', 'inband', 'info', 'auto', 'auto_info'], 'Doit correspondre au réglage DTMF du poste'),
    E('direct_media', 'Média direct'), E('media_encryption', 'Chiffrement (SRTP)', 'sel', ['no', 'sdes', 'dtls']), E('media_encryption_optimistic', 'Chiffrement si possible'),
    E('t38_udptl', 'Fax T.38'), E('fax_detect', 'Détection de fax'), E('inband_progress', 'Tonalités dans le média'), E('preferred_codec_only', 'Un seul codec dans la réponse'), E('use_ptime', 'Respecter ptime')] },
  { k: 'nat', l: 'NAT', i: Shuffle, f: [E('rtp_symmetric', 'RTP symétrique'), E('force_rport', 'Forcer rport'), E('rewrite_contact', 'Réécrire le Contact'),
    E('media_address', 'Adresse média', 'text'), E('ice_support', 'ICE'), E('rtp_keepalive', 'Maintien RTP (s)', 'int')] },
  { k: 'dev', l: 'Appareils', i: MonitorSmartphone, f: [A('max_contacts', 'Appareils en même temps', 'int', 'Poste, softphones et applications enregistrés sur la même ligne'),
    A('remove_existing', 'Remplacer l’appareil le plus ancien', 'bool'), A('qualify_frequency', 'Vérification de présence (s)'), A('qualify_timeout', 'Délai de réponse (s)'),
    A('default_expiration', 'Durée d’enregistrement (s)'), A('maximum_expiration', 'Durée maximale (s)'), E('device_state_busy_at', 'Occupé à partir de (appels)', 'int'), E('allow_subscribe', 'Supervision (BLF) autorisée')] },
  { k: 'sec', l: 'Sécurité', i: Shield, f: [E('contact_permit', 'Enregistrement autorisé depuis', 'text', undefined, 'Adresses IP ou réseaux séparés par des virgules. Laisser vide : les postes chez les clients s’enregistrent sans liste blanche'),
    E('contact_deny', 'Enregistrement refusé depuis', 'text', undefined, '0.0.0.0/0 pour tout refuser sauf les adresses autorisées'), E('permit', 'Appels autorisés depuis', 'text'), E('deny', 'Appels refusés depuis', 'text'), E('allow_transfer', 'Transfert autorisé')] },
  { k: 'tim', l: 'Minuteries', i: Timer, f: [E('rtp_timeout', 'Coupure sans média (s)', 'int'), E('rtp_timeout_hold', 'Coupure en attente (s)', 'int'),
    E('timers', 'Minuteur de session', 'sel', ['no', 'yes', 'required', 'always', 'forced']), E('timers_sess_expires', 'Durée de session (s)', 'int'), E('timers_min_se', 'Durée minimale (s)', 'int')] },
  { k: 'id', l: 'Identité', i: UserRound, f: [E('send_pai', 'Envoyer P-Asserted-Identity'), E('send_rpid', 'Envoyer Remote-Party-ID'), E('trust_id_inbound', 'Identité reçue de confiance'),
    E('trust_id_outbound', 'Transmettre l’identité'), E('callerid_privacy', 'Confidentialité', 'sel', ['allowed', 'allowed_not_screened', 'prohib', 'prohib_not_screened', 'unavailable']),
    E('language', 'Langue des annonces', 'text'), E('tone_zone', 'Tonalités', 'text')] },
];
const TYPED: Record<S, Set<string>> = { endpoint: new Set(THEMES.flatMap((t) => t.f).filter((f) => f.s === 'endpoint').map((f) => f.k)), aor: new Set(THEMES.flatMap((t) => t.f).filter((f) => f.s === 'aor').map((f) => f.k)) };
const BOOL_L: Record<string, string> = { yes: 'Oui', no: 'Non' };
const SEC_L: Record<S, string> = { endpoint: 'Endpoint', aor: 'AOR' };

function split(own: Record<S, Row[]>) {
  const typed = { endpoint: {} as Record<string, string>, aor: {} as Record<string, string> }; const free = { endpoint: [] as Row[], aor: [] as Row[] };
  for (const s of ['endpoint', 'aor'] as S[]) for (const r of own[s]) {
    if (TYPED[s].has(r.k) && own[s].filter((x) => x.k === r.k).length === 1) typed[s][r.k] = r.v; else free[s].push({ ...r });
  }
  return { typed, free };
}

export function LineSipEd({ id, lineId, close, say, onSaved }: { id: string; lineId: number; close: () => void; say: (t: string) => void; onSaved?: () => void }) {
  const base = `/clients/${id}/lines/${lineId}/sip`;
  const [d, setD] = useState<any>(null);
  const [f, setF] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const init = (r: any) => { setD(r); setF({ ...split(r.own), codecs: [...r.codecs], transport: r.transport, tab: 'adv' }); };
  useEffect(() => { api(base).then(init).catch((e) => setErr(e.message)); }, [base]);
  const up = (p: any) => setF((x: any) => ({ ...x, ...p }));

  if (err) return <Ed icon={<Network size={20} />} title="Ligne SIP" close={close} foot={null}><p className="err">{err}</p></Ed>;
  if (!d || !f) return <Ed icon={<Network size={20} />} title="Ligne SIP" close={close} foot={null}><p className="loading"><Loader2 size={16} className="spin" />Lecture dans Wazo…</p></Ed>;

  const badKey = (['endpoint', 'aor'] as S[]).some((s) => (f.free[s] as Row[]).some((r) => r.k.trim() && !d.keys[s].includes(r.k.trim())));
  const body = () => {
    const opts: Record<S, Row[]> = { endpoint: [], aor: [] };
    for (const s of ['endpoint', 'aor'] as S[]) {
      const free = (f.free[s] as Row[]).filter((r) => r.k.trim() && r.v.trim()).map((r) => ({ k: r.k.trim(), v: r.v.trim() }));
      const typed = Object.entries(f.typed[s] as Record<string, string>).filter(([k, v]) => v.trim() && !free.some((r) => r.k === k)).map(([k, v]) => ({ k, v: v.trim() }));
      opts[s] = [...typed, ...free];
    }
    return { opts, codecs: f.codecs, transport: f.transport };
  };
  async function save() {
    setBusy(true);
    try { init(await api(base, { method: 'PUT', body: body() })); say(`Ligne ${d.line.ext} enregistrée`); onSaved?.(); close(); }
    catch (e: any) { say(e.message); }
    setBusy(false);
  }
  const tabs: [string, string][] = [['adv', 'Réglages'], ['codecs', 'Codecs'], ['raw', 'Options PJSIP']];
  const ti = Math.max(0, tabs.findIndex(([k]) => k === f.tab));

  return (
    <Ed icon={<Network size={20} />} title={`Ligne ${d.line.ext}`} close={close} wide
      sub={<span className="rk-sub"><span className="pk">{d.line.who}</span><span className="mute mono">{d.line.sip}</span>{d.templates.length > 0 && <span className="chip">Modèle {d.templates.join(', ')}</span>}</span>}
      foot={<><span className="xsp" /><button className="btn pri" disabled={badKey || busy} onClick={save}>{busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />}Enregistrer</button></>}>
      <div className="rk-tabs" role="tablist" aria-label="Parties de la ligne" style={{ '--i': ti } as React.CSSProperties}>
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={f.tab === k} className={f.tab === k ? 'on' : ''} onClick={() => up({ tab: k })}>{l}</button>)}<i aria-hidden="true" />
      </div>
      <div className="rk-pane" key={f.tab}>
        {f.tab === 'adv' ? <Adv f={f} up={up} d={d} /> : f.tab === 'codecs' ? <Codecs f={f} up={up} d={d} /> : <Raw f={f} up={up} d={d} />}
      </div>
    </Ed>
  );
}

function Adv({ f, up, d }: { f: any; up: (p: any) => void; d: any }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set(['med']));
  const needle = q.trim().toLowerCase();
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <div className="rk-adv">
      <div className="ls-hdr">
        <div className="xsr rk-find" style={{ flex: 1 }}><Search size={15} /><input className="in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un réglage" aria-label="Rechercher un réglage" /></div>
        <Lbl l="Transport"><select className="in" value={f.transport ?? ''} onChange={(e) => up({ transport: e.target.value || null })}>
          <option value="">Défaut Wazo</option>{d.transports.map((t: any) => <option key={t.uuid} value={t.uuid}>{t.name}</option>)}</select></Lbl>
      </div>
      {THEMES.map((th, i) => {
        const fs = th.f.filter((x) => !needle || `${x.l} ${x.k}`.toLowerCase().includes(needle)); if (!fs.length) return null;
        const n = th.f.filter((x) => (f.typed[x.s][x.k] ?? '') !== '').length; const on = !!needle || open.has(th.k); const I = th.i;
        return (
          <section key={th.k} className={`rk-th ${on ? 'open' : ''}`} style={{ animationDelay: `${i * 0.035}s` }}>
            <button className="rk-thh" aria-expanded={on} onClick={() => toggle(th.k)}><span className="ni"><I size={15} /></span><b>{th.l}</b>{n > 0 && <span className="rk-cnt">{n}</span>}<ChevronDown size={16} className="rk-chv" /></button>
            {on && <div className="rk-tb">{fs.map((x) => <FieldL key={`${x.s}.${x.k}`} x={x} f={f} up={up} d={d} />)}</div>}
          </section>);
      })}
    </div>
  );
}

function FieldL({ x, f, up, d }: { x: Fd; f: any; up: (p: any) => void; d: any }) {
  const cur = f.typed[x.s][x.k] ?? ''; const gv = d.tpl[x.s]?.[x.k] ?? '';
  const lock = (f.free[x.s] as Row[]).some((r) => r.k.trim() === x.k);
  const set = (v: string) => up({ typed: { ...f.typed, [x.s]: { ...f.typed[x.s], [x.k]: v } } });
  if (lock) return <Lbl l={x.l} k={x.k} q={x.q}><input className="in mono" disabled value="" placeholder="Options PJSIP" /></Lbl>;
  if (x.t === 'bool' || x.t === 'sel') {
    const o = x.t === 'bool' ? ['yes', 'no'] : x.o!;
    return <Lbl l={x.l} k={x.k} q={x.q}><select className={`in ${cur ? 'rk-set' : ''}`} value={cur} onChange={(e) => set(e.target.value)}>
      <option value="">{gv ? `Modèle : ${BOOL_L[gv] ?? gv}` : 'Défaut Wazo'}</option>{o.map((v) => <option key={v} value={v}>{x.t === 'bool' ? BOOL_L[v] : v}</option>)}</select></Lbl>;
  }
  return <Lbl l={x.l} k={x.k} q={x.q}><input className={`in mono ${cur ? 'rk-set' : ''}`} value={cur} spellCheck={false} inputMode={x.t === 'int' ? 'numeric' : undefined} maxLength={255}
    placeholder={gv || 'Défaut Wazo'} onChange={(e) => set(x.t === 'int' ? e.target.value.replace(/\D/g, '') : e.target.value.replace(/[\r\n]/g, ''))} /></Lbl>;
}

function Codecs({ f, up, d }: { f: any; up: (p: any) => void; d: any }) {
  const drag = useDrag<string>(f.codecs, (l) => up({ codecs: l }));
  const free = (d.allCodecs as string[]).filter((c) => !f.codecs.includes(c));
  const move = (c: string, by: number) => { const l = [...f.codecs]; const i = l.indexOf(c); const j = i + by; if (j < 0 || j >= l.length) return; l.splice(i, 1); l.splice(j, 0, c); up({ codecs: l }); };
  return (
    <div className="eds">
      <h3>Ordre de préférence</h3>
      {f.codecs.length === 0 && <p className="mute">Codecs du modèle : {(d.tpl.codecs as string[]).map((c) => CODEC_L[c] ?? c).join(', ') || 'défaut Wazo'}</p>}
      <div className="rk-ord rk-cod">{f.codecs.map((c: string, i: number) => { const { cls, ...dp } = drag(c); return (
        <div key={c} className={`rk-it ${cls}`} {...dp} tabIndex={0} aria-label={`${CODEC_L[c] ?? c}, position ${i + 1}`}
          onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); move(c, e.key === 'ArrowUp' ? -1 : 1); } }}>
          <GripVertical size={14} /><span className="rk-n">{i + 1}</span><b>{CODEC_L[c] ?? c}</b><code className="rk-key">{c}</code>
          <button className="ib" onClick={() => up({ codecs: f.codecs.filter((x: string) => x !== c) })} aria-label={`Retirer ${CODEC_L[c] ?? c}`}><X size={14} /></button></div>); })}</div>
      {free.length > 0 && <div className="rk-add2"><span className="rk-chips">{free.map((c) => (
        <button key={c} type="button" className="chip pick" onClick={() => up({ codecs: [...(f.codecs.length ? f.codecs : d.tpl.codecs), c].filter((x: string, i: number, a: string[]) => a.indexOf(x) === i) })}><Plus size={12} />{CODEC_L[c] ?? c}</button>))}</span></div>}
      {f.codecs.length > 0 && <button className="btn sm2 rk-reset" onClick={() => up({ codecs: [] })}><RotateCcw size={14} />Codecs du modèle</button>}
    </div>
  );
}

function Raw({ f, up, d }: { f: any; up: (p: any) => void; d: any }) {
  return (
    <div className="rk-adv">{(['endpoint', 'aor'] as S[]).map((s) => {
      const rows: Row[] = f.free[s]; const keys: string[] = d.keys[s];
      const set = (l: Row[]) => up({ free: { ...f.free, [s]: l } });
      return (
        <div className="rk-raw" key={s}>
          <h4><Braces size={14} />{SEC_L[s]}<code className="rk-key">{s}</code></h4>
          {(d.foreign[s] as Row[]).map((r, i) => <div className="rk-kv ro" key={`f${i}`}><Lock size={13} /><code>{r.k}</code><code>{r.v}</code><span className="chip">Réglé dans Wazo</span></div>)}
          {rows.map((r, i) => { const bad = !!r.k.trim() && !keys.includes(r.k.trim()); return (
            <div className={`rk-kv ${bad ? 'bad' : ''}`} key={i}>
              <input className="in mono" list={`ls-k-${s}`} value={r.k} placeholder="option" aria-label={`Option ${SEC_L[s]}`} spellCheck={false} onChange={(e) => set(rows.map((y, j) => (j === i ? { ...y, k: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40) } : y)))} />
              <input className="in mono" value={r.v} placeholder={d.tpl[s]?.[r.k] ? `Modèle : ${d.tpl[s][r.k]}` : 'valeur'} aria-label={`Valeur ${r.k}`} spellCheck={false} maxLength={255}
                onChange={(e) => set(rows.map((y, j) => (j === i ? { ...y, v: e.target.value.replace(/[\r\n]/g, '') } : y)))} />
              <button className="ib dan" onClick={() => set(rows.filter((_, j) => j !== i))} aria-label="Retirer l’option"><Trash2 size={14} /></button></div>); })}
          <datalist id={`ls-k-${s}`}>{keys.map((k) => <option key={k} value={k} />)}</datalist>
          <button className="btn sm2 ghost rk-addo" disabled={rows.length >= 60} onClick={() => set([...rows, { k: '', v: '' }])}><Plus size={14} />Option</button>
        </div>);
    })}</div>
  );
}
