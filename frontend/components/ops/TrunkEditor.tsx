'use client';
// Fiche d'un trunk SIP : « Trunk » (formulaire court du modèle d'opérateur),
// « Codecs » (ordre de préférence au glisser-déposer) et « Avancé » (tous les
// réglages PJSIP rangés par thème, plus un éditeur libre par section).
// Rien de sensible ne revient du serveur : le mot de passe est « Défini ».
import { useEffect, useRef, useState } from 'react';
import {
  AudioLines, Braces, ChevronDown, GripVertical, Hash, Heading, KeyRound, Loader2, Lock, Network, PhoneIncoming, PhoneOutgoing, Plus, RefreshCw,
  RotateCcw, Save, Search, Shuffle, Timer, Trash2, Waypoints, X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { Ed, Lbl, Sw, useDrag } from './rk-ui';

export const SECS = ['endpoint', 'aor', 'auth', 'outbound_auth', 'registration', 'registration_outbound_auth', 'identify'] as const;
export type Sec = (typeof SECS)[number];
type Row = { k: string; v: string };
type Ic = React.ComponentType<{ size?: number }>;
export const CODEC_L: Record<string, string> = { alaw: 'G.711 A-law', ulaw: 'G.711 u-law', g722: 'G.722', g729: 'G.729', opus: 'Opus', gsm: 'GSM', ilbc: 'iLBC', g726: 'G.726', speex: 'Speex' };
const CIDF: [string, string][] = [['national', '02…'], ['+E164', '+33…'], ['E164', '33…']];
const SEC_L: Record<Sec, string> = { endpoint: 'Endpoint', aor: 'AOR', auth: 'Auth', outbound_auth: 'Outbound auth', registration: 'Registration', registration_outbound_auth: 'Registration outbound auth', identify: 'Identify' };
const fmt = (s: string) => { const d = (s || '').replace(/\D/g, ''); return d.length === 10 ? d.replace(/(\d{2})(?=\d)/g, '$1 ') : s || ''; };

// ---------- réglages avancés ----------
type PK = 'label' | 'host' | 'port' | 'transport' | 'domain' | 'proxy' | 'proxy2' | 'context' | 'templates' | 'register' | 'username' | 'authUser' | 'password' | 'number' | 'callerId' | 'cidFormat' | 'codecs';
type Field = { s: Sec; k: string; l: string; t: 'text' | 'int' | 'bool' | 'sel'; o?: string[]; q?: string } | { s: 'p'; k: PK; l: string; q?: string };
const F = (s: Sec, k: string, l: string, t: 'text' | 'int' | 'bool' | 'sel' = 'text', o?: string[], q?: string): Field => ({ s, k, l, t, o, q });
const P = (k: PK, l: string, q?: string): Field => ({ s: 'p', k, l, q });
const THEMES: { k: string; l: string; i: Ic; f: Field[] }[] = [
  { k: 'cnx', l: 'Connexion', i: Waypoints, f: [P('label', 'Nom'), P('host', 'Serveur'), P('port', 'Port'), P('transport', 'Transport'), P('domain', 'Domaine SIP'), P('proxy', 'Proxy sortant'),
    P('proxy2', 'Proxy de secours', 'Les appels qui arrivent par ce proxy sont aussi reconnus. Pour sortir par lui, mets-le en proxy sortant.'), P('context', 'Contexte entrant'), P('templates', 'Modèles parents'),
    F('aor', 'contact', 'Contact'), F('aor', 'outbound_proxy', 'Proxy sortant de l’AOR'), F('endpoint', 'outbound_proxy', 'Proxy sortant de l’endpoint')] },
  { k: 'reg', l: 'Enregistrement', i: RefreshCw, f: [P('register', 'Enregistrement'), F('registration', 'server_uri', 'URI du serveur'), F('registration', 'client_uri', 'URI du client'),
    F('registration', 'contact_user', 'Utilisateur Contact'), F('registration', 'outbound_proxy', 'Proxy sortant'), F('registration', 'expiration', 'Durée (s)', 'int'),
    F('registration', 'retry_interval', 'Nouvel essai après (s)', 'int'), F('registration', 'forbidden_retry_interval', 'Nouvel essai après refus (s)', 'int'), F('registration', 'max_retries', 'Essais au plus', 'int'),
    F('registration', 'auth_rejection_permanent', 'Refus d’authentification définitif', 'bool'), F('registration', 'line', 'Ligne', 'bool', undefined, 'Les appels entrants sont reconnus par la ligne enregistrée'),
    F('registration', 'support_path', 'Path', 'bool')] },
  { k: 'auth', l: 'Authentification', i: KeyRound, f: [P('username', 'Identifiant SIP'), P('authUser', 'Identifiant d’authentification'), P('password', 'Mot de passe SIP'),
    F('outbound_auth', 'realm', 'Domaine d’authentification'), F('registration_outbound_auth', 'realm', 'Domaine d’authentification de l’enregistrement'),
    F('auth', 'username', 'Identifiant exigé de l’opérateur', 'text', undefined, 'Pour un opérateur qui s’authentifie auprès de Wazo, avec le même mot de passe')] },
  { k: 'in', l: 'Identification des appels entrants', i: PhoneIncoming, f: [P('number', 'Numéro du trunk'),
    F('endpoint', 'identify_by', 'Reconnaître par', 'sel', ['ip', 'username', 'header', 'header,username', 'ip,username', 'auth_username']),
    F('identify', 'match', 'Adresses reconnues', 'text', undefined, 'Adresses IP, réseaux ou noms d’hôte, séparés par des virgules'), F('identify', 'match_header', 'En-tête reconnu'),
    F('identify', 'srv_lookups', 'Résolution SRV', 'bool'), F('endpoint', 'trust_id_inbound', 'Identité reçue de confiance', 'bool')] },
  { k: 'out', l: 'Numéro présenté', i: PhoneOutgoing, f: [P('callerId', 'Numéro présenté'), P('cidFormat', 'Format'), F('endpoint', 'from_user', 'Utilisateur From'), F('endpoint', 'from_domain', 'Domaine From'),
    F('endpoint', 'send_pai', 'Envoyer P-Asserted-Identity', 'bool'), F('endpoint', 'send_rpid', 'Envoyer Remote-Party-ID', 'bool'), F('endpoint', 'trust_id_outbound', 'Transmettre l’identité', 'bool'),
    F('endpoint', 'callerid_privacy', 'Confidentialité', 'sel', ['allowed', 'allowed_not_screened', 'allowed_passed_screen', 'allowed_failed_screen', 'prohib', 'prohib_not_screened', 'prohib_passed_screen', 'prohib_failed_screen', 'unavailable'])] },
  { k: 'hdr', l: 'En-têtes SIP', i: Heading, f: [F('endpoint', 'send_diversion', 'Envoyer Diversion', 'bool'), F('endpoint', 'send_history_info', 'Envoyer History-Info', 'bool'),
    F('endpoint', 'user_eq_phone', 'Ajouter user=phone', 'bool'), F('endpoint', '100rel', '100rel', 'sel', ['no', 'yes', 'required', 'peer_supported']),
    F('endpoint', 'suppress_q850_reason_headers', 'Sans en-tête Reason Q.850', 'bool'), F('endpoint', 'contact_user', 'Utilisateur Contact'), F('registration', 'contact_header_params', 'Paramètres Contact')] },
  { k: 'med', l: 'Média et codecs', i: AudioLines, f: [P('codecs', 'Codecs'), F('endpoint', 'direct_media', 'Média direct', 'bool'), F('endpoint', 'preferred_codec_only', 'Un seul codec dans la réponse', 'bool'),
    F('endpoint', 'media_encryption', 'Chiffrement', 'sel', ['no', 'sdes', 'dtls']), F('endpoint', 'inband_progress', 'Tonalités dans le média', 'bool'), F('endpoint', 't38_udptl', 'Fax T.38', 'bool'),
    F('endpoint', 'fax_detect', 'Détection de fax', 'bool'), F('endpoint', 'moh_passthrough', 'Musique d’attente de l’opérateur', 'bool'), F('endpoint', 'use_ptime', 'Respecter ptime', 'bool')] },
  { k: 'nat', l: 'NAT', i: Shuffle, f: [F('endpoint', 'rtp_symmetric', 'RTP symétrique', 'bool'), F('endpoint', 'force_rport', 'Forcer rport', 'bool'), F('endpoint', 'rewrite_contact', 'Réécrire le Contact', 'bool'),
    F('endpoint', 'media_address', 'Adresse média'), F('endpoint', 'ice_support', 'ICE', 'bool'), F('endpoint', 'rtp_keepalive', 'Maintien RTP (s)', 'int')] },
  { k: 'tim', l: 'Minuteries', i: Timer, f: [F('aor', 'qualify_frequency', 'Vérification de présence (s)', 'int'), F('aor', 'qualify_timeout', 'Délai de réponse (s)', 'int'),
    F('endpoint', 'rtp_timeout', 'Coupure sans média (s)', 'int'), F('endpoint', 'rtp_timeout_hold', 'Coupure en attente (s)', 'int'), F('endpoint', 'timers', 'Minuteur de session', 'sel', ['no', 'yes', 'required', 'always', 'forced']),
    F('endpoint', 'timers_sess_expires', 'Durée de session (s)', 'int'), F('endpoint', 'timers_min_se', 'Durée minimale (s)', 'int')] },
  { k: 'dtmf', l: 'DTMF', i: Hash, f: [F('endpoint', 'dtmf_mode', 'Mode DTMF', 'sel', ['rfc4733', 'inband', 'info', 'auto', 'auto_info'])] },
];
const TYPED: Record<Sec, Set<string>> = Object.fromEntries(SECS.map((s) => [s, new Set(THEMES.flatMap((t) => t.f).filter((x) => x.s === s).map((x) => x.k))])) as any;
const BOOL_L: Record<string, string> = { yes: 'Oui', no: 'Non' };

// Surcharges lues dans Wazo : une valeur simple d'un champ typé va dans ce champ,
// le reste (valeur retirée, valeurs multiples, autres clés) dans l'éditeur libre.
export function splitOpts(opts: Record<Sec, Row[]> | undefined) {
  const typed = {} as Record<Sec, Record<string, string>>; const free = {} as Record<Sec, Row[]>;
  for (const s of SECS) {
    typed[s] = {}; free[s] = [];
    const rows = opts?.[s] ?? [];
    for (const r of rows) {
      const n = rows.filter((x) => x.k === r.k).length;
      if (TYPED[s].has(r.k) && r.v && n === 1) typed[s][r.k] = r.v; else free[s].push({ ...r });
    }
  }
  return { typed, free };
}
export function freshTrunk(d: any, model: string) {
  const m = d.sip.models[model];
  return { id: null, model, label: '', username: '', authUser: '', password: '', number: '', callerId: '', host: m.host, port: String(m.port), transport: m.transport, domain: m.domain,
    proxy: m.proxy, proxy2: '', register: m.register, codecs: [...d.sip.base], cidFormat: m.cidFormat, context: '', templates: undefined, ...splitOpts(undefined), foreign: {}, hasPassword: false,
    status: null, sip: true, tab: 'gen' };
}
export function loadTrunk(t: any) {
  const p = t.params ?? {};
  return { id: t.id, model: t.model, ...p, label: p.label ?? t.label, port: String(p.port ?? 5060), number: fmt(p.number ?? ''), callerId: fmt(p.callerId ?? ''), password: '', hasPassword: !!t.hasPassword,
    status: t.status, register: !!t.register, context: t.context ?? '', templates: t.templates, ...splitOpts(t.opts), foreign: t.foreign ?? {}, sip: t.sip, tab: 'gen' };
}
const keep = (v: string, re: RegExp) => (v ?? '').replace(re, '');
// Corps envoyé au serveur (DTO strict) ; `pw` : avec le mot de passe saisi.
function bodyOf(f: any, pw: boolean) {
  const opts: Record<string, Row[]> = {};
  for (const s of SECS) {
    const free = (f.free[s] as Row[]).filter((r) => r.k.trim()).map((r) => ({ k: r.k.trim(), v: r.v.trim() }));
    const typed = Object.entries(f.typed[s] as Record<string, string>).filter(([k, v]) => v.trim() !== '' && !free.some((r) => r.k === k)).map(([k, v]) => ({ k, v: v.trim() }));
    if (typed.length || free.length) opts[s] = [...typed, ...free];
  }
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
  const badKey = SECS.some((s) => (f.free[s] as Row[]).some((r) => r.k.trim() && !d.sip.keys[s].includes(r.k.trim())));
  const pwOk = f.id ? true : f.model === 'orange' && !f.username.trim() ? true : f.password.length >= 8;
  const ok = f.sip && !badKey && pwOk && f.codecs.length > 0 && (f.model === 'unyc' ? f.username.trim() && f.number.replace(/\D/g, '').length >= 3 : f.host.trim() && (!f.register || f.username.trim()));
  const tabs: [string, string][] = [['gen', 'Trunk'], ['codecs', 'Codecs'], ['adv', 'Avancé']];
  const ti = Math.max(0, tabs.findIndex(([k]) => k === f.tab));
  return (
    <Ed icon={<Network size={20} />} title={f.id ? f.label : 'Nouveau trunk'} close={close} wide={f.tab === 'adv'}
      sub={<span className="rk-sub"><span className="pk">{M[f.model]?.l ?? 'Autre'}</span>{f.id && f.register && <span className={`edst ${recon ? 'chg' : st?.registered ? '' : 'err'}`} role="status"><i />{recon ? 'Reconnexion…' : st == null ? 'Statut inconnu' : st.registered ? 'Enregistré' : 'Non enregistré'}</span>}</span>}
      foot={<>{f.id && <button className="btn dan2" disabled={!!busy} onClick={del}><Trash2 size={15} />Supprimer</button>}<span className="xsp" />
        <button className="btn pri" disabled={!ok || !!busy} onClick={() => save(bodyOf(f, true))}>{busy === 'save' ? <Loader2 size={15} className="spin" /> : <Save size={15} />}Enregistrer</button></>}>
      <div className="rk-tabs" role="tablist" aria-label="Parties du trunk" style={{ '--i': ti } as React.CSSProperties}>
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={f.tab === k} className={f.tab === k ? 'on' : ''} onClick={() => up({ tab: k })}>{l}</button>)}<i aria-hidden="true" />
      </div>
      <div className="rk-pane" key={f.tab}>
        {!f.sip ? <p className="hint warn2">Trunk non SIP : il se règle dans Wazo</p>
          : f.tab === 'gen' ? <Simple f={f} up={up} d={d} pick={pick} />
          : f.tab === 'codecs' ? <Codecs f={f} up={up} d={d} />
          : <Advanced f={f} up={up} d={d} base={base} />}
      </div>
    </Ed>
  );
}

function Simple({ f, up, d, pick }: { f: any; up: (p: any) => void; d: any; pick: (m: string) => void }) {
  const m = f.model;
  return (<>
    {!f.id && <div className="eds"><span className="seg rk-models" role="radiogroup" aria-label="Opérateur">{Object.keys(d.sip.models).map((k) => (
      <button key={k} role="radio" aria-checked={m === k} className={m === k ? 'on' : ''} onClick={() => pick(k)}>{d.sip.models[k].l}</button>))}</span></div>}
    <div className="eds rk-simple" key={m}>
      {m !== 'unyc' && <Lbl l="Serveur"><input className="in mono" value={f.host} onChange={(e) => up({ host: e.target.value.replace(/^sips?:/i, '').trim() })} placeholder="sip.operateur.fr" /></Lbl>}
      {m !== 'orange' && <>
        <Lbl l="Identifiant SIP"><input className="in mono" value={f.username} autoComplete="off" spellCheck={false} onChange={(e) => up({ username: e.target.value.trim() })} /></Lbl>
        <Lbl l="Mot de passe SIP"><input className="in" type="password" autoComplete="new-password" value={f.password} onChange={(e) => up({ password: e.target.value })} placeholder={f.hasPassword ? 'Défini' : ''} /></Lbl>
      </>}
      <Lbl l="Numéro du trunk"><input className="in mono" inputMode="tel" value={f.number} onChange={(e) => up({ number: e.target.value })} placeholder="02 00 00 00 00" /></Lbl>
      <Lbl l="Numéro présenté"><input className="in mono" inputMode="tel" value={f.callerId} onChange={(e) => up({ callerId: e.target.value })} placeholder={fmt(f.number) || 'Numéro du trunk'} /></Lbl>
    </div>
  </>);
}

function Codecs({ f, up, d }: { f: any; up: (p: any) => void; d: any }) {
  const drag = useDrag<string>(f.codecs, (l) => up({ codecs: l }));
  const free = (d.sip.codecs as string[]).filter((c) => !f.codecs.includes(c));
  const move = (c: string, by: number) => { const l = [...f.codecs]; const i = l.indexOf(c); const j = i + by; if (j < 0 || j >= l.length) return; l.splice(i, 1); l.splice(j, 0, c); up({ codecs: l }); };
  return (
    <div className="eds">
      <h3>Ordre de préférence</h3>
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

function Advanced({ f, up, d, base }: { f: any; up: (p: any) => void; d: any; base: string }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set(['cnx']));
  const [gen, setGen] = useState<Record<Sec, Row[]> | null>(null);
  const seq = useRef(0);
  const pkey = JSON.stringify(bodyOf(f, false));
  // Aperçu du modèle (valeurs grisées des champs) recalculé quand les paramètres changent.
  useEffect(() => {
    const n = ++seq.current;
    const t = setTimeout(() => api(`${base}/trunks/apercu`, { method: 'POST', body: JSON.parse(pkey) }).then((r) => { if (n === seq.current) setGen(r.gen); }).catch(() => null), 250);
    return () => clearTimeout(t);
  }, [pkey, base]);
  const g = (s: Sec, k: string) => (gen?.[s] ?? []).filter((r) => r.k === k).map((r) => r.v).join(', ');
  const needle = q.trim().toLowerCase();
  const hit = (x: Field) => !needle || `${x.l} ${x.k}`.toLowerCase().includes(needle);
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const freeN = SECS.reduce((a, s) => a + (f.free[s] as Row[]).length, 0);
  const rawHit = !needle || 'options pjsip'.includes(needle) || SECS.some((s) => (f.free[s] as Row[]).some((r) => r.k.includes(needle)) || d.sip.keys[s].some((k: string) => k.includes(needle)));
  return (
    <div className="rk-adv">
      <div className="xsr rk-find"><Search size={15} /><input className="in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un réglage" aria-label="Rechercher un réglage" /></div>
      {THEMES.map((th, ti) => {
        const fs = th.f.filter(hit); if (!fs.length) return null;
        const n = th.f.filter((x) => x.s !== 'p' && (f.typed[x.s][x.k] ?? '') !== '').length;
        const on = !!needle || open.has(th.k); const I = th.i;
        return (
          <section key={th.k} className={`rk-th ${on ? 'open' : ''}`} style={{ animationDelay: `${ti * 0.03}s` }}>
            <button className="rk-thh" aria-expanded={on} onClick={() => toggle(th.k)}><span className="ni"><I size={15} /></span><b>{th.l}</b>{n > 0 && <span className="rk-cnt">{n}</span>}<ChevronDown size={16} className="rk-chv" /></button>
            {on && <div className="rk-tb">{fs.map((x) => <FieldV key={`${x.s}.${x.k}`} x={x} f={f} up={up} d={d} g={g} />)}</div>}
          </section>);
      })}
      {rawHit && (
        <section className={`rk-th ${needle || open.has('raw') ? 'open' : ''}`}>
          <button className="rk-thh" aria-expanded={!!needle || open.has('raw')} onClick={() => toggle('raw')}><span className="ni"><Braces size={15} /></span><b>Options PJSIP</b>{freeN > 0 && <span className="rk-cnt">{freeN}</span>}<ChevronDown size={16} className="rk-chv" /></button>
          {(needle || open.has('raw')) && <div className="rk-tb">{SECS.map((s) => <RawSec key={s} s={s} f={f} up={up} d={d} g={g} />)}</div>}
        </section>)}
    </div>
  );
}

function FieldV({ x, f, up, d, g }: { x: Field; f: any; up: (p: any) => void; d: any; g: (s: Sec, k: string) => string }) {
  const M = d.sip.models[f.model];
  if (x.s === 'p') {
    const k = x.k; const txt = (ph?: string, extra?: any) => <Lbl l={x.l} q={x.q}><input className="in mono" value={f[k] ?? ''} placeholder={ph} spellCheck={false} {...extra} onChange={(e) => up({ [k]: e.target.value })} /></Lbl>;
    if (k === 'label') return txt(fmt(f.number) || M.l);
    if (k === 'host') return txt(M.host || 'sip.operateur.fr');
    if (k === 'domain') return txt(f.host);
    if (k === 'proxy2') return <>{txt(M.backup || '', { list: `rk-bk-${f.model}` })}{M.backup && <datalist id={`rk-bk-${f.model}`}><option value={M.backup} /></datalist>}</>;
    if (k === 'port') return txt('5060', { inputMode: 'numeric', onChange: (e: any) => up({ port: e.target.value.replace(/\D/g, '').slice(0, 5) }) });
    if (k === 'username' || k === 'authUser') return txt(k === 'authUser' ? f.username : '', { autoComplete: 'off' });
    if (k === 'number' || k === 'callerId') return txt(k === 'callerId' ? fmt(f.number) : '', { inputMode: 'tel' });
    if (k === 'proxy') return txt('');
    if (k === 'password') return <Lbl l={x.l}><input className="in" type="password" autoComplete="new-password" value={f.password} onChange={(e) => up({ password: e.target.value })} placeholder={f.hasPassword ? 'Défini' : ''} /></Lbl>;
    if (k === 'transport') return <Lbl l={x.l}><span className="seg">{['udp', 'tcp', 'tls'].filter((t) => d.sip.transports.includes(t) || f.transport === t).map((t) => (
      <button key={t} className={f.transport === t ? 'on' : ''} onClick={() => up({ transport: t, port: t === 'tls' && f.port === '5060' ? '5061' : t !== 'tls' && f.port === '5061' ? '5060' : f.port })}>{t.toUpperCase()}</button>))}</span></Lbl>;
    if (k === 'cidFormat') return <Lbl l={x.l} q="Format attendu par l’opérateur pour le numéro présenté"><span className="seg">{CIDF.map(([c, l]) => <button key={c} className={f.cidFormat === c ? 'on' : ''} onClick={() => up({ cidFormat: c })}>{l}</button>)}</span></Lbl>;
    if (k === 'register') return <div className="vor rk-vor"><span className="vol"><b>{x.l}</b></span><Sw on={f.register} set={(v) => up({ register: v })} label={x.l} /></div>;
    if (k === 'context') return <Lbl l={x.l}><select className="in" value={f.context} onChange={(e) => up({ context: e.target.value })}>
      {!f.id && <option value="">{d.sip.incalls[0] ?? 'Aucun'}</option>}{[...new Set([...(f.id && f.context ? [f.context] : []), ...d.sip.incalls])].map((c: string) => <option key={c} value={c}>{c}</option>)}</select></Lbl>;
    if (k === 'templates') {
      const cur: string[] = f.templates ?? [d.sip.defTemplates.global, f.register ? d.sip.defTemplates.reg : null].filter(Boolean);
      return <Lbl l={x.l}><span className="rk-chips">{d.sip.templates.map((t: any) => { const on = cur.includes(t.uuid); return (
        <button key={t.uuid} type="button" className={`chip pick ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => up({ templates: on ? cur.filter((u) => u !== t.uuid) : [...cur, t.uuid].slice(0, 4) })}>{t.label}</button>); })}</span></Lbl>;
    }
    if (k === 'codecs') return <Lbl l={x.l}><button type="button" className="btn sm2 rk-codb" onClick={() => up({ tab: 'codecs' })}><AudioLines size={14} />{f.codecs.map((c: string) => CODEC_L[c] ?? c).join(', ')}</button></Lbl>;
    return null;
  }
  const s = x.s; const cur = f.typed[s][x.k] ?? ''; const gv = g(s, x.k);
  const lock = (f.free[s] as Row[]).some((r) => r.k.trim() === x.k);
  const set = (v: string) => up({ typed: { ...f.typed, [s]: { ...f.typed[s], [x.k]: v } } });
  if (lock) return <Lbl l={x.l} k={x.k} q={x.q}><input className="in mono" disabled value="" placeholder="Options PJSIP" /></Lbl>;
  if (x.t === 'bool' || x.t === 'sel') {
    const o = x.t === 'bool' ? ['yes', 'no'] : x.o!;
    return <Lbl l={x.l} k={x.k} q={x.q}><select className={`in ${cur ? 'rk-set' : ''}`} value={cur} onChange={(e) => set(e.target.value)}>
      <option value="">{gv ? `Modèle : ${BOOL_L[gv] ?? gv}` : 'Défaut Wazo'}</option>{o.map((v) => <option key={v} value={v}>{x.t === 'bool' ? BOOL_L[v] : v}</option>)}</select></Lbl>;
  }
  return <Lbl l={x.l} k={x.k} q={x.q}><input className={`in mono ${cur ? 'rk-set' : ''}`} value={cur} spellCheck={false} inputMode={x.t === 'int' ? 'numeric' : undefined} maxLength={255}
    placeholder={gv || 'Défaut Wazo'} onChange={(e) => set(x.t === 'int' ? e.target.value.replace(/[^\d.]/g, '') : e.target.value.replace(/[\r\n]/g, ''))} /></Lbl>;
}

function RawSec({ s, f, up, d, g }: { s: Sec; f: any; up: (p: any) => void; d: any; g: (s: Sec, k: string) => string }) {
  const rows: Row[] = f.free[s]; const foreign: Row[] = f.foreign?.[s] ?? [];
  const keys: string[] = d.sip.keys[s];
  const set = (l: Row[]) => up({ free: { ...f.free, [s]: l } });
  return (
    <div className="rk-raw">
      <h4>{SEC_L[s]}<code className="rk-key">{s}</code></h4>
      {foreign.map((r, i) => <div className="rk-kv ro" key={`f${i}`}><Lock size={13} /><code>{r.k}</code><code>{r.v}</code><span className="chip">Réglé dans Wazo</span></div>)}
      {rows.map((r, i) => { const bad = !!r.k.trim() && !keys.includes(r.k.trim()); return (
        <div className={`rk-kv ${bad ? 'bad' : ''}`} key={i}>
          <input className="in mono" list={`rk-k-${s}`} value={r.k} placeholder="option" aria-label={`Option ${SEC_L[s]}`} spellCheck={false} onChange={(e) => set(rows.map((y, j) => (j === i ? { ...y, k: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40) } : y)))} />
          <input className="in mono" value={r.v} placeholder={r.k && g(s, r.k) ? `Retirée (modèle : ${g(s, r.k)})` : 'valeur'} aria-label={`Valeur ${r.k || SEC_L[s]}`} spellCheck={false} maxLength={255}
            onChange={(e) => set(rows.map((y, j) => (j === i ? { ...y, v: e.target.value.replace(/[\r\n]/g, '') } : y)))} />
          <button className="ib dan" onClick={() => set(rows.filter((_, j) => j !== i))} aria-label="Retirer l’option"><Trash2 size={14} /></button></div>); })}
      <datalist id={`rk-k-${s}`}>{keys.map((k) => <option key={k} value={k} />)}</datalist>
      <button className="btn sm2 ghost rk-addo" disabled={rows.length >= 60} onClick={() => set([...rows, { k: '', v: '' }])}><Plus size={14} />Option</button>
    </div>
  );
}
