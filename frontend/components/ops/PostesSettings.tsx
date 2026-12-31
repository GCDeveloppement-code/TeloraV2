'use client';
import { ThemeNav } from './ThemeNav';
// Réglages des postes (comptes GC), comme l'onglet « Phone » d'un Yeastar :
// un niveau commun au client et un niveau propre à chaque poste, qui l'emporte.
// Guidé (toutes marques, puis Yealink) et paramètres bruts Yealink. Une valeur
// vide reprend celle du niveau au-dessus. Les explications sont derrière « ? ».
import { useEffect, useRef, useState } from 'react';
import { useFocusIn } from '@/lib/focus';
import { createPortal } from 'react-dom';
import { Braces, CheckCircle2, ChevronDown, Cpu, Languages, Loader2, Lock, MonitorSmartphone, Moon, Network, PhoneCall, Plus, Save, ScrollText, Search, ShieldCheck, SlidersHorizontal, Smartphone, Trash2, Volume2, X, XCircle, Zap } from '@/components/icons';
import { api } from '@/lib/api';
import { Lbl, Q } from './rk-ui';
import { RingPlay } from './RingPlay';
import './raccordement.css';
import './postes-settings.css';

type Fam = 'fixe' | 'sansfil';
type F = { fam?: Fam; k: string; l: string; t: 'sel' | 'bool' | 'int' | 'text' | 'wall'; o?: [string, string][]; min?: number; max?: number; q?: string; y?: string };
type G = { fam?: Fam; k: string; l: string; brand?: 'yealink'; f: F[] };
type Cat = { groups: G[]; blocked: { p: string; why: string }[]; maxRaw: number };
type Row = { k: string; v: string };
type Level = { set: Record<string, string>; raw: Row[] };
type Apply = 'now' | 'night';
type Ic = React.ComponentType<{ size?: number }>;
const FAM: Record<Fam, string> = { fixe: 'Téléphones fixes', sansfil: 'Sans fil' };
const ICON: Record<string, Ic> = { ycomb: Smartphone, aff: Languages, net: Network, voix: ShieldCheck, log: ScrollText, yapp: PhoneCall, yaff: MonitorSmartphone, ysnd: Volume2 };

let catP: Promise<Cat> | null = null;
const loadCat = (id: string) => (catP ??= api<Cat>(`/clients/${id}/devices/settings/catalog`).catch((e) => { catP = null; throw e; }));
const count = (l: Level | null) => (l ? Object.keys(l.set).length + l.raw.length : 0);
const label = (f: F, v: string | undefined) => (v === undefined || v === '' ? '' : f.t === 'bool' ? (v === '1' ? 'Oui' : 'Non') : f.o?.find(([x]) => x === v)?.[1] ?? v);
const blockedWhy = (cat: Cat, k: string) => cat.blocked.find((b) => k.toLowerCase().startsWith(b.p))?.why ?? null;

// ---------- carte du client (onglet Postes) ----------
export function PhoneSettingsCard({ id, say, onDone, extra }: { id: string; say: (t: string) => void; onDone?: () => void; extra?: React.ReactNode }) {
  const [cat, setCat] = useState<Cat | null>(null);
  const [cur, setCur] = useState<(Level & { pending: boolean; devices: number; brands: string[]; fams: Fam[] }) | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = () => api<any>(`/clients/${id}/devices/settings`).then(setCur).catch(() => setCur(null));
  useEffect(() => { loadCat(id).then(setCat).catch(() => null); load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!cat || !cur) return extra ? <div>{extra}</div> : null;
  const n = count(cur);
  const sum = cat.groups.flatMap((g) => g.f).filter((f) => cur.set[f.k] !== undefined).slice(0, 4).map((f) => `${f.l} : ${label(f, cur.set[f.k])}`);

  async function save(l: Level, apply: Apply) {
    setBusy(true);
    try {
      const r = await api<any>(`/clients/${id}/devices/settings`, { method: 'PUT', body: { ...l, apply } });
      setCur(r); setOpen(false); onDone?.();
      say(apply === 'now' ? `Réglages envoyés à ${r.envoyes} poste${r.envoyes > 1 ? 's' : ''}${r.echecs ? `, ${r.echecs} en échec` : ''}` : `Réglages enregistrés : ${r.postes} poste${r.postes > 1 ? 's' : ''} les recevront cette nuit`);
    } catch (e: any) { say(e.message); }
    setBusy(false);
  }

  return (
    <div className="pvc pst-card">
      <div className="pvl">
        <span className="ni"><SlidersHorizontal size={16} /></span>
        <div className="pvlt"><b>Réglages des postes du client<Q t="Communs à tous les postes du client. Un poste peut avoir ses propres réglages, qui l’emportent." /></b>
          <span className="pst-sum">{n === 0 ? <small className="mute">Réglages par défaut de Wazo</small> : sum.map((s) => <span key={s} className="chip">{s}</span>)}{n > sum.length && <span className="chip">+{n - sum.length}</span>}
            {cur.pending && <span className="chip pst-night"><Moon size={12} />Envoi cette nuit</span>}</span></div>
        {extra}<button className="btn pri sm2" onClick={() => setOpen(true)}><SlidersHorizontal size={14} />Régler</button>
      </div>
      {open && <SettingsEd cat={cat} title="Réglages des postes du client" sub={<span className="rk-sub"><span className="pk">{cur.devices} poste{cur.devices > 1 ? 's' : ''}</span></span>}
        mine={cur} up={null} fams={cur.fams} brand={cur.brands.length ? (cur.brands.includes('yealink') ? 'yealink' : cur.brands[0]) : 'yealink'} busy={busy} close={() => setOpen(false)} save={save} />}
    </div>
  );
}

// ---------- fiche du poste (tiroir) ----------
export function DeviceSettings({ id, deviceId, say, onDone }: { id: string; deviceId: string; say: (t: string) => void; onDone?: () => void }) {
  const [cat, setCat] = useState<Cat | null>(null);
  const [d, setD] = useState<any>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = `/clients/${id}/devices/${deviceId}/settings`;
  useEffect(() => { setD(null); setOpen(false); loadCat(id).then(setCat).catch(() => null); api(base).then(setD).catch(() => setD(null)); }, [base, id]);
  if (!cat || !d) return null;
  const n = count(d.own);

  async function save(l: Level, apply: Apply) {
    setBusy(true);
    try {
      const r = await api<any>(base, { method: 'PUT', body: { ...l, apply } });
      setD(r); setOpen(false); onDone?.();
      say(apply === 'now' ? (r.sent ? 'Réglages envoyés au poste' : 'Enregistré, mais l’envoi au poste a échoué : redémarre-le ou relance son autoprovisioning') : 'Réglages enregistrés : le poste les recevra cette nuit');
    } catch (e: any) { say(e.message); }
    setBusy(false);
  }

  const bo = d.fam === 'sansfil';
  return (
    <section className="dacc pst-dev">
      <h4 aria-level={3}><Cpu size={15} />{bo ? 'Réglages de la borne' : 'Réglages du poste'}</h4>
      <dl className="dl2"><dt>{bo ? 'Propres à la borne' : 'Propres au poste'}</dt><dd>{n === 0 ? <span className="mute">Aucun, réglages du client</span> : `${n} réglage${n > 1 ? 's' : ''}`}</dd></dl>
      <div className="dacb"><button className="btn sm2" disabled={d.waiting} onClick={() => setOpen(true)}><SlidersHorizontal size={14} />{bo ? 'Régler cette borne' : 'Régler ce poste'}</button></div>
      {open && <SettingsEd cat={cat} title={`Réglages ${bo ? 'de la borne' : 'du poste'} ${d.mac}`} sub={<span className="rk-sub"><span className="pk">{d.model || 'Poste'}</span>{d.version && <span className="mute mono">{d.version}</span>}</span>}
        mine={d.own} up={d.client} fams={[d.fam]} brand={d.brand} busy={busy} close={() => setOpen(false)} save={save} />}
    </section>
  );
}

// ---------- éditeur ----------
function SettingsEd({ cat, title, sub, mine, up, fams, brand, busy, close, save }: { cat: Cat; title: string; sub: React.ReactNode; mine: Level; up: Level | null; fams: Fam[]; brand: string; busy: boolean; close: () => void; save: (l: Level, a: Apply) => void }) {
  const yea = brand === 'yealink';
  const [set, setSet] = useState<Record<string, string>>({ ...mine.set });
  const [raw, setRaw] = useState<Row[]>(mine.raw.map((r) => ({ ...r })));
  const [tab, setTab] = useState<'g' | 'r'>('g');
  const [apply, setApply] = useState<Apply>('now');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set(['aff']));
  // Un poste ne montre que les réglages de sa famille. Au niveau du client, ceux d'une seule famille le disent.
  const mix = fams.length !== 1, fits = (x: { fam?: Fam }) => !x.fam || mix || fams[0] === x.fam;
  const groups = cat.groups.filter((g) => (!g.brand || yea) && fits(g)).map((g) => ({ ...g, f: g.f.filter(fits) })).filter((g) => g.f.length);
  const needle = q.trim().toLowerCase();
  const hit = (f: F) => !needle || `${f.l} ${f.k} ${f.y ?? ''}`.toLowerCase().includes(needle);
  const eff = { ...(up?.set ?? {}), ...set };
  const errs = [
    ...(eff.vlan_enabled === '1' && !eff.vlan_id ? ['VLAN activé : indique le numéro de VLAN'] : []),
    ...(eff.syslog_enabled === '1' && !eff.syslog_ip ? ['Journal système activé : indique le serveur'] : []),
    ...(eff.dns_enabled === '1' && !eff.dns_ip ? ['DNS imposé : indique le serveur'] : []),
  ];
  const rawBad = raw.some((r) => r.k.trim() && (!/^[A-Za-z0-9][A-Za-z0-9_.-]{1,119}$/.test(r.k.trim()) || blockedWhy(cat, r.k.trim())));
  const changed = JSON.stringify({ s: set, r: raw.filter((r) => r.k.trim()) }) !== JSON.stringify({ s: mine.set, r: mine.raw });
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const put = (k: string, v: string) => setSet((s) => { const n = { ...s }; if (v === '') delete n[k]; else n[k] = v; return n; });
  const body = (): Level => ({ set, raw: raw.filter((r) => r.k.trim()).map((r) => ({ k: r.k.trim(), v: r.v.trim() })) });
  const tabs: [string, string][] = [['g', 'Guidé'], ...(yea ? [['r', 'Paramètres bruts']] as [string, string][] : [])];
  const ti = Math.max(0, tabs.findIndex(([k]) => k === tab));

  return (
    <Dlg icon={<SlidersHorizontal size={20} />} title={title} sub={sub} close={close}
      foot={<>
        {errs[0] && <small className="err pst-err">{errs[0]}</small>}<span className="xsp" />
        <span className="seg pst-apply" role="radiogroup" aria-label="Application">
          <button role="radio" aria-checked={apply === 'night'} className={apply === 'night' ? 'on' : ''} onClick={() => setApply('night')}><Moon size={13} />Cette nuit</button>
          <button role="radio" aria-checked={apply === 'now'} className={apply === 'now' ? 'on' : ''} onClick={() => setApply('now')}><Zap size={13} />Maintenant</button>
        </span><Q t="Un poste lit ses réglages en redémarrant : « Maintenant » coupe les appels en cours. « Cette nuit » : vers 3 h." />
        <button className="btn pri" disabled={!changed || !!errs.length || rawBad || busy} onClick={() => save(body(), apply)}>{busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />}Enregistrer</button></>}>
      <div className="rk-tabs" role="tablist" aria-label="Réglages" style={{ '--i': ti } as React.CSSProperties}>
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k as 'g' | 'r')}>{l}</button>)}<i aria-hidden="true" />
      </div>
      <div className="rk-pane" key={tab}>
        {tab === 'g' ? (
          <div className="rk-adv">
            <div className="xsr rk-find"><Search size={15} /><input className="in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un réglage" aria-label="Rechercher un réglage" /></div>
            <ThemeNav needle={needle} items={groups.flatMap((g) => {
              const fs = g.f.filter((f) => hit(f) && (f.t !== 'wall' || (!!up && set[f.k] !== undefined))); if (!fs.length) return [];
              const n = g.f.filter((f) => set[f.k] !== undefined).length; const I = ICON[g.k] ?? SlidersHorizontal;
              return [{ k: g.k, l: g.l, icon: <I size={15} />, n, tag: mix && g.fam ? <span className="chip pst-brand">{FAM[g.fam]}</span> : g.brand ? <span className="chip pst-brand">Yealink</span> : undefined, body: fs.map((f) => <FieldS key={f.k} f={mix && f.fam && !g.fam ? { ...f, l: `${f.l} (${FAM[f.fam].toLowerCase()})` } : f} v={set[f.k] ?? ''} upv={up?.set[f.k]} put={put} />) }];
            })} />
          </div>
        ) : (
          <div className="rk-raw pst-raw">
            {up && up.raw.length > 0 && <>{up.raw.map((r, i) => <div className="rk-kv ro" key={`c${i}`}><Lock size={13} /><code>{r.k}</code><code>{r.v}</code><span className="chip">Client</span></div>)}</>}
            {raw.map((r, i) => { const why = r.k.trim() ? blockedWhy(cat, r.k.trim()) : null; const badk = !!r.k.trim() && !/^[A-Za-z0-9][A-Za-z0-9_.-]{1,119}$/.test(r.k.trim()); return (
              <div className={`rk-kv ${why || badk ? 'bad' : ''}`} key={i} title={why ? `Interdit : ${why}` : undefined}>
                <input className="in mono" value={r.k} placeholder="features.redial_tone" aria-label="Clé Yealink" spellCheck={false} onChange={(e) => setRaw(raw.map((y, j) => (j === i ? { ...y, k: e.target.value.replace(/\s/g, '').slice(0, 120) } : y)))} />
                <input className="in mono" value={r.v} placeholder="valeur" aria-label={`Valeur ${r.k}`} spellCheck={false} maxLength={512} onChange={(e) => setRaw(raw.map((y, j) => (j === i ? { ...y, v: e.target.value.replace(/[\r\n]/g, '') } : y)))} />
                <button className="ib dan" onClick={() => setRaw(raw.filter((_, j) => j !== i))} aria-label="Retirer"><Trash2 size={14} /></button>
                {why && <small className="err pst-why">{why}</small>}</div>); })}
            <button className="btn sm2 ghost rk-addo" disabled={raw.length >= cat.maxRaw} onClick={() => setRaw([...raw, { k: '', v: '' }])}><Plus size={14} />Paramètre</button>
            <p className="pst-legend"><Braces size={13} />Fin du fichier Yealink<Q t="Ajoutées en fin de fichier .cfg Yealink : elles l’emportent sur le reste. Clés du guide d’administration du modèle. Interdites : compte SIP, provisioning, firmware, certificats, heure, Action URL." /></p>
          </div>)}
      </div>
    </Dlg>
  );
}

// Fenêtre centrée : en-tête lisible, contenu qui défile, actions en pied fixe.
export function Dlg({ icon, title, sub, close, foot, children }: { icon: React.ReactNode; title: string; sub?: React.ReactNode; close: () => void; foot: React.ReactNode; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', k); document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [close]);
  const box = useRef<HTMLDivElement>(null);
  useFocusIn(box, true);
  // Portail dans .app : sort des parents transformés (tiroir) tout en gardant les variables et la police du thème.
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="pst-ov" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={box} className="pst-dlg" role="dialog" aria-modal="true" aria-label={title}>
        <header className="pst-dh"><span className="ni">{icon}</span><div className="pst-dt"><h2>{title}</h2>{sub}</div><button className="ib" onClick={close} aria-label="Fermer"><X size={16} /></button></header>
        <div className="pst-db">{children}</div>
        <footer className="pst-df">{foot}</footer>
      </div>
    </div>, document.querySelector('.app') ?? document.body);
}

function FieldS({ f, v, upv, put }: { f: F; v: string; upv?: string; put: (k: string, v: string) => void }) {
  const inh = upv !== undefined ? `Client : ${label(f, upv)}` : 'Défaut Wazo';
  // Choisi dans l'espace client : ici, on ne peut que revenir au fond d'origine.
  if (f.t === 'wall') return <Lbl l={f.l} k={f.y} q={f.q}><select className="in rk-set" value={v} onChange={(e) => put(f.k, e.target.value)}>{v !== 'Default.jpg' && <option value={v}>Choisi par le client</option>}<option value="Default.jpg">D’origine</option></select></Lbl>;
  if (f.t === 'bool' || f.t === 'sel') {
    const o: [string, string][] = f.t === 'bool' ? [['1', 'Oui'], ['0', 'Non']] : f.o!;
    const field = <Lbl l={f.l} k={f.y} q={f.q}><select className={`in ${v ? 'rk-set' : ''}`} value={v} onChange={(e) => put(f.k, e.target.value)}>
      <option value="">{inh}</option>{o.map(([x, l]) => <option key={x} value={x}>{l}</option>)}</select></Lbl>;
    return f.k === 'y_ring' ? <div className="pst-ring">{field}<RingPlay file={v || upv || ''} /></div> : field;
  }
  return <Lbl l={f.l} k={f.y} q={f.q}><input className={`in mono ${v ? 'rk-set' : ''}`} value={v} spellCheck={false} inputMode={f.t === 'int' ? 'numeric' : undefined} maxLength={f.t === 'int' ? 5 : 253}
    placeholder={upv ?? (f.t === 'int' ? `${f.min} à ${f.max}` : 'Défaut Wazo')} onChange={(e) => put(f.k, f.t === 'int' ? e.target.value.replace(/\D/g, '') : e.target.value.trim())} /></Lbl>;
}
