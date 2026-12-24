'use client';
// Vue du parc : tous les postes en panne chez tous les clients, avec la cause, et des
// actions groupées pour les équipes GC. Un partenaire voit seulement ses clients.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Box, Building2, CheckCircle2, ChevronDown, ChevronRight, Download, Loader2, Moon, PhoneOff, PlugZap, Radio, RefreshCw, RotateCw, Search, Settings2, SlidersHorizontal, Upload, Users, X, Zap } from '@/components/icons';
import { Lockup } from '@/components/Brand';
import { CmdButton, CmdPalette, useCmdK, type CmdItem } from '@/components/CmdPalette';
import { Help } from '@/components/Help';
import { UserBlock } from '@/components/RailParts';
import { useMe } from '@/components/Shell';
import { adminCmd } from '@/components/admin/AdminSide';
import { Dlg } from '@/components/ops/PostesSettings';
import { api } from '@/lib/api';
import { useApi } from '@/lib/cache';
import { CAUSES, detail, extOf, isPanne, items, lasting, pl, recap, when, type Act, type Cause, type Done, type Fleet, type Item, type Row } from './model';
import './parc.css';

const ICO: Record<Cause, React.ComponentType<{ size?: number }>> = { site: PlugZap, off: PhoneOff, borne: Radio, conf: Settings2, ref: AlertTriangle, neuf: Box, fw: Download };
const PAGE = 60;
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function Check({ on, some, label, onChange }: { on: boolean; some?: boolean; label: string; onChange: () => void }) {
  const r = useRef<HTMLInputElement>(null);
  useEffect(() => { if (r.current) r.current.indeterminate = !!some && !on; }, [some, on]);
  return <label className="pcx"><input ref={r} type="checkbox" checked={on} onChange={onChange} aria-label={label} /></label>;
}
function Problem({ r }: { r: Row }) {
  const c = CAUSES.find((x) => x.k === r.cause)!, I = ICO[r.cause], d = detail(r);
  return <><span className={`pill ${c.t}`}><I size={13} />{c.l}</span>{r.night && <span className="pill idle"><Moon size={13} />Cette nuit</span>}{d && <small title={r.err ?? undefined}>{d}</small>}</>;
}
function Since({ r, now }: { r: Row; now: number }) {
  if (!r.since) return null;
  return r.exact ? <><b>{lasting(r.since, now)}</b><small>{when(r.since, now)}</small></> : <><b>Plus de {lasting(r.since, now)}</b><small>Début inconnu</small></>;
}

export function Parc() {
  const me = useMe();
  const router = useRouter();
  const { data: f, error, reload } = useApi<Fleet>(me ? '/parc' : null, { every: 30000 });
  const [q, setQ] = useState('');
  const [k, setK] = useState<Cause | ''>('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [more, setMore] = useState(PAGE);
  const [ask, setAsk] = useState<'send' | 'reboot' | 'update' | null>(null);
  const [res, setRes] = useState<{ t: string; bad: boolean } | null>(null);
  const [pal, setPal] = useState(false);
  const openPal = useCallback(() => setPal(true), []);
  useCmdK(openPal);
  const { data: cls } = useApi<{ id: string; name: string; city: string; partner: { name: string } }[]>(pal ? '/clients' : null, { fresh: 60000 });

  const found = useMemo(() => {
    const n = plain(q.trim());
    return (f?.rows ?? []).filter((r) => !n || plain(`${r.client.name} ${r.client.partner} ${r.ext.join(' ')} ${r.who} ${r.model} ${r.mac}`).includes(n));
  }, [f, q]);
  const shown = useMemo(() => found.filter((r) => (k ? r.cause === k : isPanne(r))), [found, k]);
  const list = useMemo(() => items(shown), [shown]);
  // Une action ne porte que sur ce qui est affiché : un poste caché par un filtre n'est jamais touché.
  const picked = useMemo(() => shown.filter((r) => sel.has(r.id)), [shown, sel]);
  useEffect(() => { setMore(PAGE); }, [q, k]);

  if (!me) return null;
  const gc = me.kind === 'GC';
  const put = (rows: Row[]) => setSel((s) => { const n = new Set(s), all = rows.every((r) => n.has(r.id)); rows.forEach((r) => (all ? n.delete(r.id) : n.add(r.id))); return n; });
  const count = (c: Cause | '') => found.filter((r) => (c ? r.cause === c : isPanne(r))).length;
  const chips = [{ k: '' as const, l: 'En panne' }, ...CAUSES.filter((c) => c.k === k || f?.rows.some((r) => r.cause === c.k))];
  const href = (r: Row) => `/clients/${r.client.id}?poste=${r.id}`;
  const palItems: CmdItem[] = [
    { kind: 'Page', t: 'Tous les clients', go: () => router.push('/') },
    { kind: 'Page', t: 'Affichage', s: 'Design, icônes, lecture', go: () => router.push('/affichage') },
    ...(cls ?? []).map((c) => ({ kind: 'Client', t: c.name, s: `${c.partner.name}, ${c.city}`, go: () => router.push(`/clients/${c.id}`) })),
    ...(gc ? adminCmd((h) => router.push(h)) : []),
  ];
  const line = (r: Row, inSite = false) => (
    <tr key={r.id} className={`${sel.has(r.id) ? 'on' : ''} ${inSite ? 'in' : ''}`}>
      {gc && <td className="c-x"><Check on={sel.has(r.id)} label={`Choisir le poste ${r.ext[0] ?? r.mac} de ${r.client.name}`} onChange={() => put([r])} /></td>}
      <td className="c-c">{!inSite && <><b>{r.client.name}</b><small>{r.client.partner}</small></>}</td>
      <td className="c-p"><Link href={href(r)}><b>{r.borne ? extOf(r) : `${r.ext[0] ?? ''} ${r.who}`}</b><small>{r.model}</small></Link></td>
      <td className="c-k">{inSite ? r.night && <span className="pill idle"><Moon size={13} />Cette nuit</span> : <Problem r={r} />}</td>
      <td className="c-s"><Since r={r} now={f!.at} /></td>
      <td className="c-g"><Link href={href(r)} tabIndex={-1} aria-hidden="true"><ChevronRight size={16} /></Link></td>
    </tr>);
  const block = (it: Item) => {
    if (!it.site || it.rows.length < 2) return line(it.rows[0]);
    const o = open.has(it.key), r = it.rows[0], n = it.rows.filter((x) => sel.has(x.id)).length;
    const flip = () => setOpen((s) => { const x = new Set(s); if (o) x.delete(it.key); else x.add(it.key); return x; });
    return [
      <tr key={it.key} className={n === it.rows.length ? 'on' : ''}>
        {gc && <td className="c-x"><Check on={n === it.rows.length} some={n > 0} label={`Choisir les ${it.rows.length} postes de ${r.client.name}`} onChange={() => put(it.rows)} /></td>}
        <td className="c-c"><b>{r.client.name}</b><small>{r.client.partner}</small></td>
        <td className="c-p"><button type="button" onClick={flip} aria-expanded={o}><b>{pl(it.rows.length, 'poste')}</b><small>{o ? 'Masquer' : 'Voir les postes'}</small></button></td>
        <td className="c-k"><Problem r={{ ...r, night: it.rows.every((x) => x.night) }} /></td>
        <td className="c-s"><Since r={it.rows.reduce((a, b) => ((b.since ?? Infinity) < (a.since ?? Infinity) ? b : a))} now={f!.at} /></td>
        <td className={`c-g ${o ? 'o' : ''}`} onClick={flip}><ChevronDown size={16} /></td>
      </tr>,
      ...(o ? it.rows.map((x) => line(x, true)) : []),
    ];
  };
  const done = (a: Act, d: Done) => { setAsk(null); setSel(new Set()); setRes({ t: recap(a, d, f?.night ?? null), bad: d.failed + d.notRun > 0 }); reload().catch(() => null); };
  const allOn = shown.length > 0 && picked.length === shown.length;

  return (
    <div className="sh scr">
      <aside className="side">
        <Link href="/" className="sbl" aria-label="Accueil Telora"><Lockup /></Link>
        <CmdButton onClick={openPal} />
        <nav className="sw" aria-label="Espace">
          <Link href="/" className="sp"><Building2 size={16} />Clients</Link>
          <Link href="/parc" className="sp on" aria-current="page"><Radio size={16} />Parc</Link>
          {gc && <><Link href="/admin" className="sp"><SlidersHorizontal size={16} />Admin</Link><Link href="/comptes" className="sp"><Users size={16} />Comptes</Link></>}
        </nav>
        <span style={{ flex: 1 }} />
        <UserBlock me={me} />
      </aside>
      <main className="main" id="contenu" tabIndex={-1}>
        <div className="hdr"><div className="hrow">
          <div><h1>Parc</h1><p>{f ? <><span className="num">{f.total}</span> poste{f.total > 1 ? 's' : ''} chez <span className="num">{f.clients}</span> client{f.clients > 1 ? 's' : ''}{f.sip && <> · <span className="num">{f.down}</span> en panne</>}</> : 'Chargement…'}</p></div>
          <label className="srch"><Search size={16} /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client, poste, modèle" aria-label="Rechercher dans le parc" /></label>
        </div></div>
        <div className="body prc"><div className="prc-in">
          {error && <p className="err" role="alert">{error}</p>}
          {!f && !error && <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture de Wazo…</p>}
          {f && !f.sip && <p className="prc-w bad" role="alert"><AlertTriangle size={16} />Le serveur téléphonique ne donne pas l’état des postes. Impossible de savoir qui est en panne.</p>}
          {f?.global && <p className="prc-w bad" role="alert"><AlertTriangle size={16} />Presque tout le parc ne répond plus. La panne vient sûrement du serveur, pas des clients.</p>}
          {f && f.unread.length > 0 && <p className="prc-w"><AlertTriangle size={16} />Postes illisibles dans Wazo : {f.unread.map((u) => u.name).join(', ')}</p>}
          {res && <p className={`prc-w ${res.bad ? 'bad' : 'ok'}`} role="status">{res.bad ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}<span>{res.t}</span><button type="button" className="ib" onClick={() => setRes(null)} aria-label="Fermer"><X size={15} /></button></p>}
          {f?.sip && <>
            <div className="prc-t">
              <div className="prc-f" role="group" aria-label="Filtrer par cause">
                {chips.map((c) => <button key={c.k} type="button" className={`chip pick ${k === c.k ? 'on' : ''}`} aria-pressed={k === c.k} onClick={() => setK(c.k)}>{c.l}<b className="num">{count(c.k)}</b></button>)}
              </div>
              <Help label="Que veulent dire ces causes ?" align="end" lines={CAUSES.map((c) => <span key={c.k}><b>{c.l}</b> : {c.q}</span>)} />
            </div>
            {shown.length === 0
              ? <div className="empty2"><CheckCircle2 size={22} /><b>{q ? `Aucun poste ne correspond à « ${q} »` : 'Aucun poste en panne'}</b></div>
              : <div className="prc-b"><table className="prc-l">
                <thead><tr>{gc && <th className="c-x"><Check on={allOn} some={picked.length > 0} label="Tout sélectionner" onChange={() => put(shown)} /></th>}<th className="c-c">Client</th><th>Poste</th><th>Problème</th><th>Depuis</th><th className="c-g"><span className="sr">Ouvrir</span></th></tr></thead>
                <tbody>{list.slice(0, more).flatMap(block)}</tbody>
              </table></div>}
            {list.length > more && <button type="button" className="btn prc-m" onClick={() => setMore((n) => n + PAGE)}>Afficher la suite ({list.length - more})</button>}
          </>}
          {gc && picked.length > 0 && <div className="prc-a" role="region" aria-label="Actions sur la sélection">
            <b aria-live="polite">{pl(picked.length, 'poste')}</b>
            <button type="button" className="btn pri" onClick={() => setAsk('send')}><Upload size={15} />Renvoyer les réglages</button>
            <button type="button" className="btn" onClick={() => setAsk('reboot')} disabled={picked.every((r) => r.offline)}><RotateCw size={15} />Redémarrer</button>
            <button type="button" className="btn" onClick={() => setAsk('update')} disabled={!picked.some((r) => r.fw) || f?.night == null}><Moon size={15} />Mettre à jour cette nuit</button>
            <button type="button" className="ib" onClick={() => setSel(new Set())} aria-label="Annuler la sélection"><X size={16} /></button>
          </div>}
        </div></div>
      </main>
      <CmdPalette open={pal} onClose={() => setPal(false)} items={palItems} />
      {ask && f && picked.length > 0 && <Confirm what={ask} rows={ask === 'update' ? picked.filter((r) => r.fw) : picked} f={f} close={() => setAsk(null)} done={done} />}
    </div>
  );
}

function Confirm({ what, rows, f, close, done }: { what: 'send' | 'reboot' | 'update'; rows: Row[]; f: Fleet; close: () => void; done: (a: Act, d: Done) => void }) {
  const [night, setNight] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = useRef<HTMLButtonElement>(null);
  // La fenêtre prend le focus, puis le rend au bouton qui l'a ouverte.
  useEffect(() => { const old = document.activeElement as HTMLElement | null; go.current?.focus(); return () => old?.focus?.(); }, []);
  const act: Act = what === 'send' && night ? 'night' : what, later = act === 'night' || act === 'update';
  const max = later ? f.maxNight : f.maxNow, over = rows.length > max;
  const by = [...rows.reduce((m, r) => m.set(r.client.id, { n: (m.get(r.client.id)?.n ?? 0) + 1, l: r.client.name }), new Map<string, { n: number; l: string }>()).values()].sort((a, b) => b.n - a.n);
  const off = rows.filter((r) => r.offline).length, call = rows.filter((r) => r.busy).length;
  const notes = later ? [`Les postes redémarrent à partir de ${f.night} h et restent coupés quelques minutes.`] : [
    'Un poste peut redémarrer et rester coupé quelques minutes.',
    call > 0 && `${pl(call, 'poste')} en communication : pas touché${call > 1 ? 's' : ''}.`,
    off > 0 && (act === 'reboot' ? `${pl(off, 'poste')} hors ligne : impossible à redémarrer d’ici.` : `${pl(off, 'poste')} hors ligne : réglages pris au redémarrage.`),
  ].filter(Boolean) as string[];
  const title = { send: 'Renvoyer les réglages', reboot: 'Redémarrer', update: 'Mettre à jour cette nuit' }[what];
  const run = async () => {
    setBusy(true); setErr('');
    try { done(act, await api<Done>('/parc/actions', { method: 'POST', body: { action: act, ids: rows.map((r) => r.id) } })); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const quit = useCallback(() => { if (!busy) close(); }, [busy, close]);
  return (
    <Dlg icon={what === 'send' ? <Upload size={20} /> : what === 'reboot' ? <RotateCw size={20} /> : <Moon size={20} />} title={title} close={quit}
      sub={<span className="mute">{pl(rows.length, 'poste')} chez {pl(by.length, 'client')}</span>}
      foot={<>
        {(err || over) && <small className="err pst-err" role="alert">{err || `${max} postes au plus à la fois`}</small>}<span className="xsp" />
        {what === 'send' && f.night != null && <span className="seg pst-apply prc-when" role="radiogroup" aria-label="Quand">
          <button type="button" role="radio" aria-checked={!night} className={night ? '' : 'on'} onClick={() => setNight(false)}><Zap size={13} />Maintenant</button>
          <button type="button" role="radio" aria-checked={night} className={night ? 'on' : ''} onClick={() => setNight(true)}><Moon size={13} />Cette nuit</button>
        </span>}
        <button type="button" className="btn" onClick={quit} disabled={busy}>Annuler</button>
        <button type="button" ref={go} className="btn pri prc-go" onClick={run} disabled={busy || over}>{busy ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}{later ? 'Programmer' : what === 'send' ? 'Renvoyer' : 'Redémarrer'}</button></>}>
      <ul className="prc-cl">{by.map((c, i) => <li key={i}><span>{c.l}</span><b>{pl(c.n, 'poste')}</b></li>)}</ul>
      <ul className="prc-n">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
    </Dlg>);
}
