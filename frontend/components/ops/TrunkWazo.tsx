'use client';
// Avancé d'un trunk : les huit onglets de Wazo, dans son ordre et avec ses noms, chacun
// en tableau Option Key / Option Value. Les lignes « auto » viennent du modèle d'opérateur
// et des informations de CE trunk (calculées par le serveur, /trunks/apercu) : elles
// suivent le formulaire tant qu'on ne les touche pas. Une ligne modifiée, ajoutée ou
// retirée est une surcharge (f.ov), seule chose envoyée au serveur en plus des paramètres.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, Loader2, Lock, Minus, Plus, RotateCcw, Search } from '@/components/icons';
import { Sw } from './rk-ui';

export const SECS = ['endpoint', 'aor', 'auth', 'outbound_auth', 'registration', 'registration_outbound_auth', 'identify'] as const;
export type Sec = (typeof SECS)[number];
export type Row = { k: string; v: string };
// `del` : option du modèle retirée. Valeur vide sans `del` : saisie en cours, la valeur auto reprend.
export type Ov = Row & { id: number; del?: boolean };
export type Gen = Record<Sec, Row[]>;
type Up = (p: any) => void;

export const WTABS: [Sec | 'trunk', string][] = [['outbound_auth', 'Outbound Auth'], ['registration_outbound_auth', 'Registration Outbound Auth'], ['registration', 'Registration'], ['identify', 'Identify'],
  ['endpoint', 'Endpoint'], ['auth', 'Authentication'], ['aor', 'AOR'], ['trunk', 'Trunk']];
const CIDF: [string, string][] = [['national', '02…'], ['+E164', '+33…'], ['E164', '33…']];
const AUTHS: string[] = ['outbound_auth', 'registration_outbound_auth'];
// Options qu'on peut répéter dans une section.
const MULTI = new Set(['match', 'contact', 'permit', 'deny', 'acl', 'contact_permit', 'contact_deny', 'contact_acl']);

// Noms français (recherche, infobulle) et valeurs proposées des options courantes.
const B = ['yes', 'no'];
const INFO: Partial<Record<Sec, Record<string, [string, string[]?]>>> = {
  registration: { server_uri: ['URI du serveur'], client_uri: ['URI du client'], contact_user: ['Utilisateur Contact'], outbound_proxy: ['Proxy sortant'], expiration: ['Durée de l’enregistrement (s)'],
    retry_interval: ['Nouvel essai après (s)'], forbidden_retry_interval: ['Nouvel essai après refus (s)'], max_retries: ['Essais au plus'], auth_rejection_permanent: ['Refus d’authentification définitif', B],
    line: ['Ligne : reconnaît les appels entrants', B], support_path: ['Path', B], contact_header_params: ['Paramètres Contact'] },
  outbound_auth: { username: ['Identifiant SIP'], password: ['Mot de passe SIP'], realm: ['Domaine d’authentification'] },
  registration_outbound_auth: { username: ['Identifiant SIP'], password: ['Mot de passe SIP'], realm: ['Domaine d’authentification'] },
  auth: { username: ['Identifiant exigé de l’opérateur'] },
  aor: { contact: ['Contact'], outbound_proxy: ['Proxy sortant'], qualify_frequency: ['Vérification de présence (s)'], qualify_timeout: ['Délai de réponse (s)'] },
  identify: { match: ['Adresses reconnues'], match_header: ['En-tête reconnu'], srv_lookups: ['Résolution SRV', B] },
  endpoint: { allow: ['Codecs'], contact_user: ['Utilisateur Contact'], identify_by: ['Reconnaître les appels entrants par', ['ip', 'username', 'header', 'header,username', 'ip,username', 'auth_username']],
    outbound_proxy: ['Proxy sortant'], from_user: ['Utilisateur From'], from_domain: ['Domaine From'], trust_id_inbound: ['Identité reçue de confiance', B], trust_id_outbound: ['Transmettre l’identité', B],
    send_pai: ['Envoyer P-Asserted-Identity', B], send_rpid: ['Envoyer Remote-Party-ID', B], send_diversion: ['Envoyer Diversion', B], send_history_info: ['Envoyer History-Info', B], user_eq_phone: ['Ajouter user=phone', B],
    callerid_privacy: ['Confidentialité du numéro présenté', ['allowed', 'allowed_not_screened', 'allowed_passed_screen', 'allowed_failed_screen', 'prohib', 'prohib_not_screened', 'prohib_passed_screen', 'prohib_failed_screen', 'unavailable']],
    '100rel': ['100rel', ['no', 'yes', 'required', 'peer_supported']], suppress_q850_reason_headers: ['Sans en-tête Reason Q.850', B], direct_media: ['Média direct', B], preferred_codec_only: ['Un seul codec dans la réponse', B],
    media_encryption: ['Chiffrement du média', ['no', 'sdes', 'dtls']], inband_progress: ['Tonalités dans le média', B], t38_udptl: ['Fax T.38', B], fax_detect: ['Détection de fax', B], moh_passthrough: ['Musique d’attente de l’opérateur', B],
    use_ptime: ['Respecter ptime', B], rtp_symmetric: ['NAT : RTP symétrique', B], force_rport: ['NAT : forcer rport', B], rewrite_contact: ['NAT : réécrire le Contact', B], media_address: ['NAT : adresse média'], ice_support: ['NAT : ICE', B],
    rtp_keepalive: ['NAT : maintien RTP (s)'], rtp_timeout: ['Coupure sans média (s)'], rtp_timeout_hold: ['Coupure en attente (s)'], timers: ['Minuteur de session', ['no', 'yes', 'required', 'always', 'forced']],
    timers_sess_expires: ['Durée de session (s)'], timers_min_se: ['Durée de session minimale (s)'], dtmf_mode: ['Mode DTMF', ['rfc4733', 'inband', 'info', 'auto', 'auto_info']] },
};
const info = (s: Sec, k: string) => INFO[s]?.[k];

let seq = 0;
export const emptyOv = (): Record<Sec, Ov[]> => Object.fromEntries(SECS.map((s) => [s, []])) as any;
// Surcharges lues dans Wazo (valeur vide = option du modèle retirée).
export function loadOv(opts?: Record<Sec, Row[]>): Record<Sec, Ov[]> {
  return Object.fromEntries(SECS.map((s) => [s, (opts?.[s] ?? []).map((r) => ({ id: ++seq, k: r.k, v: r.v, ...(r.v ? {} : { del: true }) }))])) as any;
}
export function sendOv(ov: Record<Sec, Ov[]>): Partial<Record<Sec, Row[]>> {
  const out: Partial<Record<Sec, Row[]>> = {};
  for (const s of SECS) {
    const l = ov[s].filter((r) => r.k && (r.del || r.v.trim())).map((r) => ({ k: r.k, v: r.del ? '' : r.v.trim() }));
    if (l.length) out[s] = l;
  }
  return out;
}

export function Wazo({ f, up, d, gen, genErr }: { f: any; up: Up; d: any; gen: Gen | null; genErr: string }) {
  const cur: Sec | 'trunk' = f.wz;
  const root = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState('');
  // Après un ajout ou une recherche : le curseur va dans la valeur de l'option.
  useEffect(() => {
    if (!focus) return;
    root.current?.querySelector<HTMLElement>(`[data-o="${focus}"] .wz-v input`)?.focus();
    setFocus('');
  }, [focus]);
  const setSec = (s: Sec, l: Ov[], more?: any) => up({ ov: { ...f.ov, [s]: l }, ...more });
  const count = (s: Sec) => (f.ov[s] as Ov[]).filter((r) => r.k && (r.del || r.v.trim())).length;
  // Ouvre l'option trouvée ; l'ajoute si elle n'est pas encore dans le tableau.
  function reach(s: Sec, k: string) {
    const l = f.ov[s] as Ov[]; const inGen = !!gen?.[s].some((r) => r.k === k);
    const shown = (AUTHS.includes(s) && (k === 'username' || k === 'password')) || l.some((r) => r.k === k && !r.del) || (inGen && !l.some((r) => r.k === k));
    const kept = l.filter((r) => r.k !== k); // retirée : la valeur du modèle revient
    up({ wz: s, ...(shown ? {} : { ov: { ...f.ov, [s]: inGen ? kept : [...kept, { id: ++seq, k, v: '' }] } }) });
    setFocus(`${s}.${k}`);
  }
  return (
    <div className="wz" ref={root}>
      <Find d={d} reach={reach} />
      <div className="wz-tabs" role="tablist" aria-label="Onglets de Wazo">{WTABS.map(([k, l]) => (
        <button key={k} role="tab" aria-selected={cur === k} className={cur === k ? 'on' : ''} onClick={() => up({ wz: k })}>{l}{k !== 'trunk' && count(k) > 0 && <span className="rk-cnt" title="Options modifiées">{count(k)}</span>}</button>))}</div>
      <div className="wz-b" role="tabpanel" aria-label={WTABS.find(([k]) => k === cur)![1]} key={cur}>
        {cur === 'trunk' ? <TrunkTab f={f} up={up} d={d} />
          : genErr && !gen ? <p className="err">{genErr}</p>
          : !gen ? <p className="loading"><Loader2 size={16} className="spin" />Calcul des valeurs…</p>
          : <Table s={cur} f={f} up={up} d={d} gen={gen[cur]} set={(l, more) => setSec(cur, l, more)} onAdded={(k) => setFocus(`${cur}.${k}`)} />}
      </div>
    </div>
  );
}

// Recherche dans toutes les options, par nom PJSIP ou par nom français.
function Find({ d, reach }: { d: any; reach: (s: Sec, k: string) => void }) {
  const [q, setQ] = useState('');
  const n = q.trim().toLowerCase();
  const hits = useMemo(() => (n.length < 2 ? [] : WTABS.flatMap(([s, l]) => (s === 'trunk' ? [] : [...new Set([...(AUTHS.includes(s) ? ['username', 'password'] : []), ...(d.sip.keys[s] as string[])])]
    .map((k) => ({ s, l, k, t: info(s, k)?.[0] ?? '' })).filter((x) => `${x.k} ${x.t}`.toLowerCase().includes(n)))).slice(0, 12)), [n, d]);
  const go = (h: { s: Sec; k: string }) => { reach(h.s, h.k); setQ(''); };
  return (
    <div className="wz-find">
      <div className="xsr"><Search size={15} /><input className="in" value={q} placeholder="Rechercher une option" aria-label="Rechercher une option" onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) { e.preventDefault(); go(hits[0]); } if (e.key === 'Escape') setQ(''); }} /></div>
      {n.length >= 2 && <div className="wz-hits">{hits.map((h) => (
        <button key={`${h.s}.${h.k}`} onClick={() => go(h)}><code>{h.k}</code><span>{h.t}</span><small>{h.l}</small></button>))}{!hits.length && <p className="mute">Aucune option</p>}</div>}
    </div>
  );
}

function Table({ s, f, up, d, gen, set, onAdded }: { s: Sec; f: any; up: Up; d: any; gen: Row[]; set: (l: Ov[], more?: any) => void; onAdded: (k: string) => void }) {
  const ov: Ov[] = f.ov[s]; const foreign: Row[] = f.foreign?.[s] ?? []; const keys: string[] = d.sip.keys[s];
  const auth = AUTHS.includes(s);
  const genV = (k: string) => gen.find((r) => r.k === k)?.v;
  const auto = gen.filter((r) => keys.includes(r.k)); // le reste (identifiant, codecs) vient du formulaire
  const extra = ov.filter((r) => !auto.some((g) => g.k === r.k));
  const gone = ov.filter((r) => r.del);
  const used = new Set([...auto.map((r) => r.k), ...ov.map((r) => r.k)]);
  const removed = new Set(gone.map((r) => r.k));

  const edit = (k: string, id: number | null, v: string) => {
    const val = v.replace(/[\r\n]/g, '');
    if (id === null) set([...ov, { id: ++seq, k, v: val }]);
    // Valeur du modèle retapée à l'identique : la ligne redevient automatique.
    else if (val === genV(k) && ov.filter((r) => r.k === k).length === 1) set(ov.filter((r) => r.id !== id));
    else set(ov.map((r) => (r.id === id ? { ...r, v: val } : r)));
  };
  const remove = (k: string, id: number | null) => {
    const rest = ov.filter((r) => r.id !== id);
    set(k && genV(k) !== undefined && !rest.some((r) => r.k === k) ? [...rest, { id: ++seq, k, v: '', del: true }] : rest);
  };
  const reset = (k: string) => set(ov.filter((r) => r.k !== k));
  const pick = (id: number, k: string) => {
    const l = ov.filter((r) => !(r.del && r.k === k)); const g = genV(k);
    // Deuxième valeur d'une option du modèle : la première doit rester.
    const first = g !== undefined && !removed.has(k) && !l.some((r) => r.k === k) ? [{ id: ++seq, k, v: g }] : [];
    set([...first, ...l.map((r) => (r.id === id ? { ...r, k } : r))]);
    onAdded(k);
  };
  const line = (k: string, v: string, r: Ov | null, i: number) => {
    const g = genV(k); const lst = info(s, k)?.[1];
    return (
      <Line key={`${k}#${i}`} o={`${s}.${k}`} k={k} t={info(s, k)?.[0]}
        tag={r ? (g !== undefined ? <button type="button" className="ib" title={`Revenir à la valeur automatique : ${g}`} aria-label={`Revenir à la valeur automatique de ${k}`} onClick={() => reset(k)}><RotateCcw size={14} /></button> : null) : <em>auto</em>}
        del={() => remove(k, r?.id ?? null)}>
        <input className={`in mono ${r ? 'rk-set' : ''}`} value={v} placeholder={g} spellCheck={false} maxLength={255} aria-label={k} list={lst ? `wz-${s}-${k}` : undefined} onChange={(e) => edit(k, r?.id ?? null, e.target.value)} />
        {lst && <datalist id={`wz-${s}-${k}`}>{lst.map((x) => <option key={x} value={x} />)}</datalist>}
      </Line>);
  };
  return (<>
    <div className="wz-t">
      <div className="wz-r wz-th" aria-hidden="true"><b>Option Key</b><b>Option Value</b><span /></div>
      {auth && (s === 'outbound_auth' || f.register) && <>
        <Line o={`${s}.username`} k="username" t="Identifiant SIP">
          {/* Même identifiant partout, sauf si l'opérateur en donne un autre pour l'authentification. */}
          <input className="in mono" value={f.authUser || f.username} autoComplete="off" spellCheck={false} aria-label="username" onChange={(e) => up({ [f.authUser ? 'authUser' : 'username']: e.target.value.trim() })} /></Line>
        <Line o={`${s}.password`} k="password" t="Mot de passe SIP">
          <input className="in mono" type="password" autoComplete="new-password" value={f.password} placeholder={f.hasPassword ? 'Défini' : ''} aria-label="password" onChange={(e) => up({ password: e.target.value })} /></Line></>}
      {s === 'endpoint' && <Line o="endpoint.allow" k="allow" t="Codecs" tag={<em>auto</em>}>
        <input className="in mono" readOnly value={`!all,${f.codecs.join(',')}`} aria-label="allow" /><button type="button" className="btn sm2" onClick={() => up({ tab: 'codecs' })}><AudioLines size={14} />Codecs</button></Line>}
      {auto.flatMap((g) => { const l = ov.filter((r) => r.k === g.k); return !l.length ? [line(g.k, g.v, null, 0)] : l.filter((r) => !r.del).map((r, i) => line(g.k, r.v, r, i)); })}
      {extra.filter((r) => !r.del).map((r) => (r.k ? line(r.k, r.v, r, r.id) : (
        <div className="wz-r" key={r.id}>
          <select className="in mono wz-k" value="" autoFocus aria-label="Option Key" onChange={(e) => pick(r.id, e.target.value)}>
            <option value="">Choisir une option</option>{keys.filter((k) => MULTI.has(k) || removed.has(k) || !used.has(k)).map((k) => <option key={k} value={k}>{k}{info(s, k) ? ` · ${info(s, k)![0]}` : ''}</option>)}</select>
          <span className="wz-v"><input className="in mono" disabled aria-label="Option Value" /></span>
          <button type="button" className="wz-del" aria-label="Retirer la ligne" onClick={() => remove('', r.id)}><Minus size={15} /></button></div>)))}
      {s === 'auth' && extra.some((r) => r.k === 'username' && r.v) && <Line o="auth.password" k="password" t="Mot de passe SIP" tag={<em>auto</em>}><input className="in mono" readOnly value="" placeholder="Celui du trunk" aria-label="password" /></Line>}
      {foreign.map((r, i) => <Line key={`f${i}`} o={`${s}.f${i}`} k={r.k} tag={<Lock size={14} />}><input className="in mono" readOnly value={r.v} aria-label={r.k} title="Réglé dans Wazo" /></Line>)}
    </div>
    <div className="wz-f">
      <button type="button" className="btn sm2" disabled={ov.length >= 60 || ov.some((r) => !r.k)} onClick={() => set([...ov, { id: ++seq, k: '', v: '' }])}><Plus size={14} />Option</button>
      {gone.length > 0 && <span className="wz-gone">Retirées {gone.map((r) => <button key={r.id} type="button" className="chip pick" aria-label={`Remettre ${r.k}`} title={`Remettre ${r.k}`} onClick={() => reset(r.k)}><RotateCcw size={12} />{r.k}</button>)}</span>}
    </div>
  </>);
}

function Line({ o, k, t, tag, del, children }: { o: string; k: string; t?: string; tag?: React.ReactNode; del?: () => void; children: React.ReactNode }) {
  return (
    <div className="wz-r" data-o={o}>
      <span className="wz-k" title={t}>{k}</span>
      <span className="wz-v">{children}{tag && <span className="wz-tag">{tag}</span>}</span>
      {del ? <button type="button" className="wz-del" aria-label={`Retirer ${k}`} onClick={del}><Minus size={15} /></button> : <span />}
    </div>);
}

// Onglet « Trunk » de Wazo, puis ce dont Telora se sert pour remplir les autres onglets.
function TrunkTab({ f, up, d }: { f: any; up: Up; d: any }) {
  const M = d.sip.models[f.model] ?? {};
  const cur: string[] = f.templates ?? [d.sip.defTemplates.global, f.register ? d.sip.defTemplates.reg : null].filter(Boolean);
  const inp = (k: string, l: string, ph?: string, x?: any) => <Fld l={l}><input className="in mono" value={f[k] ?? ''} placeholder={ph} spellCheck={false} aria-label={l} onChange={(e) => up({ [k]: e.target.value })} {...x} /></Fld>;
  return (<>
    <div className="wz-form">
      {inp('label', 'Label', f.number || M.l)}
      <Fld l="Name"><input className="in mono" readOnly value={f.name ?? ''} placeholder="Créé à l’enregistrement" aria-label="Name" /></Fld>
      <Fld l="Transport"><select className="in mono" value={f.transport} aria-label="Transport" onChange={(e) => { const t = e.target.value; up({ transport: t, port: t === 'tls' && f.port === '5060' ? '5061' : t !== 'tls' && f.port === '5061' ? '5060' : f.port }); }}>
        {['udp', 'tcp', 'tls'].filter((t) => d.sip.transports.includes(t) || f.transport === t).map((t) => <option key={t} value={t}>transport-{t}</option>)}</select></Fld>
      <Fld l="Parent Templates"><span className="rk-chips">{d.sip.templates.map((t: any) => { const on = cur.includes(t.uuid); return (
        <button key={t.uuid} type="button" className={`chip pick ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => up({ templates: on ? cur.filter((u) => u !== t.uuid) : [...cur, t.uuid].slice(0, 4) })}>{t.label}</button>); })}</span></Fld>
      <Fld l="Context"><select className="in mono" value={f.context} aria-label="Context" onChange={(e) => up({ context: e.target.value })}>
        {!f.id && <option value="">{d.sip.incalls[0] ?? 'Aucun'}</option>}{[...new Set([...(f.id && f.context ? [f.context] : []), ...d.sip.incalls])].map((c: string) => <option key={c} value={c}>{c}</option>)}</select></Fld>
    </div>
    <h3 aria-level={2} className="wz-h">Remplissage automatique</h3>
    <div className="wz-form">
      {inp('host', 'Serveur', M.host || 'sip.operateur.fr')}
      {inp('port', 'Port', '5060', { inputMode: 'numeric', onChange: (e: any) => up({ port: e.target.value.replace(/\D/g, '').slice(0, 5) }) })}
      {inp('domain', 'Domaine SIP', f.host)}
      {inp('proxy', 'Proxy sortant')}
      {inp('proxy2', 'Proxy de secours', M.backup || '')}
      {inp('authUser', 'Identifiant d’authentification', f.username, { autoComplete: 'off' })}
      <Fld l="Enregistrement"><Sw on={f.register} set={(v) => up({ register: v })} label="Enregistrement" /></Fld>
      <Fld l="Format du numéro présenté"><span className="seg">{CIDF.map(([c, l]) => <button key={c} type="button" className={f.cidFormat === c ? 'on' : ''} aria-pressed={f.cidFormat === c} onClick={() => up({ cidFormat: c })}>{l}</button>)}</span></Fld>
    </div>
  </>);
}
const Fld = ({ l, children }: { l: string; children: React.ReactNode }) => <div className="wz-fl"><b>{l}</b><div>{children}</div></div>;
