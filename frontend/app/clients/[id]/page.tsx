'use client';
import { Fragment, use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  AlertTriangle, ArrowLeft, BarChart3, Building2, ChevronRight, Clock, ExternalLink, Eye, GitFork, Home, Loader2, Lock, MapPin, Pencil, Phone,
  Map as MapIcon, RefreshCw, RotateCcw, Route, ScrollText, Shield, SlidersHorizontal, Star, Upload, Users, Voicemail, Workflow, X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { AppRoot, Toast, useTheme } from '@/components/AppRoot';
import { CmdButton, CmdPalette, useCmdK, type CmdItem } from '@/components/CmdPalette';
import { SubTabs, UserBlock } from '@/components/RailParts';
import { useMe, type Partner } from '@/components/Shell';
import { ClientForm } from '@/components/directory/forms';
import { Lockup, WazoPill } from '@/components/Brand';
import { buildServices, hueOf, iniOf } from '@/components/services/engine';
import { OpsTab, OPS_TABS } from '@/components/ops/OpsTab';
import { Phonebook } from '@/components/ops/Phonebook';
import { Raccordement } from '@/components/ops/Raccordement';
import { DeviceAccess, DeviceLifecycle, ProvisioningCard } from '@/components/ops/PostesTools';
import { RpsState } from '@/components/ops/RpsState';
import { DeviceClock } from '@/components/ops/PostesClock';
import { DeviceSettings, PhoneSettingsCard } from '@/components/ops/PostesSettings';
import { Help } from '@/components/Help';
import { FilesView, GrpView, HorView, InspectorView, NumsView, SndView, SviView, TopBarsView, UsersView, VmView } from '@/components/services/views';
import { Mode, type ModeK } from '@/components/Mode';
import { PlanEditor } from '@/components/schema/PlanEditor';
import { Lines } from '@/components/ops/Lines';
import { Presence } from '@/components/ops/Presence';
import { RiskAllow } from '@/components/ops/RiskAllow';
import { UserForwards } from '@/components/ops/UserForwards';

// Plan des locaux (BETA) : la carte ne se charge que si l'on ouvre l'onglet.
const Locaux = dynamic(() => import('@/components/locaux/Locaux'), {
  ssr: false,
  loading: () => <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Chargement de la carte…</p>,
});

interface Client { id: string; name: string; city: string; mainNumber: string | null; partner: { id: string; name: string; color: string }; internalNote: string | null; synapseId: string | null; synapseUrl: string | null; synapseImport: { at: string; warnings: string[] } | null; sites: { id: string; name: string }[] }
interface Poste { lineId: number; deviceId: string | null; ext: string; who: string; model: string; mac: string; ip: string | null; version?: string | null; st: 'ok' | 'off' | 'fail' | 'none'; detail: string }
interface Log { id: string; at: string; actorName: string; action: string; target: string | null; ok: boolean }
interface CfgResp { published: any; draft: any | null; draftBy: string | null; draftAt: string | null; versions: { id: string; at: string; actorName: string; changes: { s: string; l: string }[] }[]; closure: any | null }
type Ic = React.ComponentType<{ size?: number }>;

// Navigation : 11 entrées (10 pour un partenaire), rangées par ce que l'on configure.
// Chaque sous-partie dit si elle part dans le brouillon ('d', à publier) ou si
// elle s'applique tout de suite dans Wazo ('i') ; '' : écran de lecture.
type Sub = [string, string, ModeK | ''];
const GR: [string, [string, string, Ic, Sub[]][]][] = [
  ['Le client', [
    ['ov', 'Vue d’ensemble', Home, [['ov', 'Vue d’ensemble', '']]],
    ['users', 'Utilisateurs', Users, [['users', 'Utilisateurs', 'd'], ['pres', 'Présence et renvois', 'i'], ['filt', 'Filtrage d’appels', 'i']]],
    ['postes', 'Postes', Phone, [['postes', 'Postes', 'i'], ['lines', 'Lignes SIP', ''], ['prov', 'À attribuer', 'i'], ['keys', 'Touches de fonction', 'i']]],
    ['locaux', 'Locaux', MapIcon, [['locaux', 'Plan des locaux', '']]]]],
  ['Les appels', [
    ['plan', 'Plan d’appel', GitFork, [['plan', 'Chemin des appels', 'd'], ['nums', 'Numéros entrants', 'd'], ['hor', 'Horaires', 'd']]],
    ['feat', 'Features', Workflow, [['grp', 'Groupes', 'd'], ['files', 'Files d’attente', 'd'], ['svi', 'SVI', 'd'], ['sb', 'Standard', 'i'], ['pick', 'Interception', 'i']]],
    ['sons', 'Sons et messageries', Voicemail, [['vm', 'Boîtes vocales', 'd'], ['vmopt', 'Options des messageries', 'd'], ['snd', 'Musiques et annonces', 'i']]],
    ['serv', 'Services', Star, [['conf', 'Conférences', 'i'], ['park', 'Parking', 'i'], ['page', 'Interphone', 'i'], ['dir', 'Annuaire', 'i'], ['fax', 'Fax', ''], ['codes', 'Codes de service', '']]],
    ['sec', 'Sécurité', Shield, [['perm', 'Droits d’appel', 'i'], ['block', 'Liste noire', ''], ['alerts', 'Alertes', 'i']]],
    ['racc', 'Trunk', Route, [['trunks', 'Trunks et sorties', 'i']]]]],
  ['Le suivi', [
    ['act', 'Activité', BarChart3, [['live', 'En direct', ''], ['cdr', 'Journal d’appels', ''], ['rec', 'Enregistrements', 'i'], ['stats', 'Rapports', '']]],
    ['hist', 'Historique', ScrollText, [['jr', 'Journal des actions', ''], ['backup', 'Versions', '']]]]],
];
// Le trunk est réservé aux équipes GC.
const grFor = (gc: boolean) => GR.map(([h, it]) => [h, it.filter((x) => gc || x[0] !== 'racc')] as typeof GR[number]);
const ITEMS = GR.flatMap(([, it]) => it);
const groupOf = (tab: string) => ITEMS.find((g) => g[3].some((x) => x[0] === tab)) ?? ITEMS[0];

function ClientView({ id }: { id: string }) {
  const me = useMe();
  const { pview, setPview, night } = useTheme();
  const [c, setC] = useState<Client | null>(null);
  const [postes, setPostes] = useState<Poste[] | null>(null);
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [cfg, setCfg] = useState<CfgResp | null>(null);
  const [cfgErr, setCfgErr] = useState('');
  const [sel, setSel] = useState<Poste | null>(null);
  const pcard = useRef<HTMLElement>(null);
  const selId = sel?.lineId;
  useEffect(() => {
    if (!selId) return;
    pcard.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setSel(null); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [selId]);
  const [busy, setBusy] = useState('');
  const [toast, setToast] = useState('');
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<Partner[] | null>(null);
  // État des écrans « services » : mêmes clés que la maquette.
  const [s, setS] = useState<any>({ tab: 'ov', view: 'sch', draft: null });
  const setState = useCallback((u: any) => setS((st: any) => { const p = typeof u === 'function' ? u(st) : u; return p ? { ...st, ...p } : st; }), []);
  const fileRef = useRef<HTMLInputElement>(null);
  // Palette « Aller à » : la liste des clients n'est lue qu'à la première ouverture.
  const [pal, setPal] = useState(false);
  const [others, setOthers] = useState<{ id: string; name: string; city: string; partner: { name: string } }[] | null>(null);
  const openPal = useCallback(() => setPal(true), []);
  useCmdK(openPal);
  useEffect(() => { if (pal && !others) api<any[]>('/clients').then(setOthers).catch(() => setOthers([])); }, [pal, others]);
  const saveT = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((t: string) => { setToast(t); setTimeout(() => setToast(''), 3200); }, []);
  // Téléphone : l'entrée active du menu horizontal reste visible.
  useEffect(() => {
    const r = document.querySelector<HTMLElement>('.rail'); const m = r?.querySelector<HTMLElement>('.mi.on');
    if (r && m && r.scrollWidth > r.clientWidth) r.scrollTo({ left: r.scrollLeft + m.getBoundingClientRect().left - r.getBoundingClientRect().left - (r.clientWidth - m.offsetWidth) / 2, behavior: 'smooth' });
  }, [s.tab]);
  const loadPostes = useCallback(() => api<Poste[]>(`/clients/${id}/postes`).then((p) => { setPostes(p); setSel((x) => (x ? p.find((y) => y.lineId === x.lineId) ?? null : null)); }).catch((e) => setErr(e.message)), [id]);
  const loadC = useCallback(() => api<Client>(`/clients/${id}`).then(setC).catch((e) => setErr(e.status === 404 ? 'Client introuvable.' : e.message)), [id]);
  const loadLogs = useCallback(() => api<Log[]>(`/audit?clientId=${id}`).then(setLogs).catch(() => null), [id]);
  const loadCfg = useCallback(() => api<CfgResp>(`/clients/${id}/config`).then((r) => { setCfg(r); setCfgErr(''); setState({ draft: r.draft }); }).catch((e) => setCfgErr(e.message)), [id, setState]);

  useEffect(() => {
    if (!me) return;
    loadC();
    loadPostes(); loadLogs(); loadCfg();
    const t = setInterval(loadPostes, 15000);
    return () => clearInterval(t);
  }, [me, id, loadC, loadPostes, loadLogs, loadCfg]);
  const openEdit = () => api<Partner[]>('/partners').then(setEdit).catch((e) => say(e.message));

  async function act(p: Poste, action: 'synchronize' | 'autoprov') {
    if (!p.deviceId) return;
    setBusy(action);
    try { await api(`/clients/${id}/postes/${p.deviceId}/${action}`, { method: 'POST', body: {} }); say(action === 'synchronize' ? `Poste ${p.ext} resynchronisé` : `Poste ${p.ext} remis en autoprovision`); loadPostes(); loadLogs(); }
    catch (e: any) { say(`Échec : ${e.message}`); loadLogs(); }
    setBusy('');
  }

  // Environnement du moteur : tout ce qui touche au serveur passe par ici.
  const env = useMemo(() => {
    if (!cfg || !c) return null;
    const PUBC = cfg.published;
    const U = PUBC.users.map((u: any) => ({ ...u, ini: iniOf(u.who), hue: hueOf(u.who), rowCls: '', role: u.email || 'Utilisateur',
      see: () => { const p = postes?.find((x) => x.ext === u.ext); if (p) { setState({ tab: 'postes' }); setSel(p); } } }));
    const persist = (d: any) => {
      if (saveT.current) clearTimeout(saveT.current);
      saveT.current = setTimeout(() => api(`/clients/${id}/draft`, { method: 'PUT', body: { data: d } }).catch((e) => say(`Brouillon non enregistré : ${e.message}`)), 600);
    };
    const publish = async (changes: { s: string; l: string }[]) => {
      if (saveT.current) { clearTimeout(saveT.current); saveT.current = null; }
      setState({ pubing: 1, pubErr: '' });
      try {
        await api(`/clients/${id}/draft`, { method: 'PUT', body: { data: s.draft } });
        setTimeout(() => setState((st: any) => (st.pubing === 1 ? { pubing: 2 } : null)), 700);
        const r = await api<{ ok: boolean; error?: string; failed?: string }>(`/clients/${id}/publish`, { method: 'POST', body: { changes } });
        if (!r.ok) { setState({ pubing: 0, pubErr: `${r.failed} (${r.error})` }); await loadCfg(); loadLogs(); return; }
        setState({ pubing: 3 });
        await loadCfg(); loadLogs();
        setState({ pubing: 4, draft: null, undo: null });
        setTimeout(() => setState({ pubing: 0, pubOk: Date.now() }), 1100);
        setTimeout(() => setState((st: any) => (st.pubOk && Date.now() - st.pubOk > 3900 ? { pubOk: 0 } : null)), 5200);
      } catch (e: any) { setState({ pubing: 0, pubErr: e.message }); }
    };
    return {
      cv: { id, name: c.name, num: c.mainNumber ?? '' }, U, wz: { q: { agents: [], calls: [] } }, PUBC,
      versions: cfg.versions.map((v) => ({ id: v.id, t: new Date(v.at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }), n: v.changes.length, diff: v.changes, who: v.actorName })),
      closure: cfg.closure, persist, publish, say, log: () => undefined,
      discard: () => api(`/clients/${id}/draft`, { method: 'DELETE' }).then(() => { loadCfg(); loadLogs(); say('Brouillon abandonné, retour à la version publiée'); }).catch((e) => say(e.message)),
      restore: (vid: string) => api(`/clients/${id}/versions/${vid}/restore`, { method: 'POST', body: {} }).then(() => { loadCfg(); loadLogs(); say('Version remise dans le brouillon, publie pour l’appliquer'); }).catch((e) => say(e.message)),
      close: (until: string, sound: string, dest?: { t: string; id: string } | null) => api(`/clients/${id}/closure`, { method: 'POST', body: { until, sound: sound || undefined, dest: dest || undefined } }).then(() => { loadCfg(); loadLogs(); say('Fermé : les appels suivent la branche « Fermé »'); }).catch((e) => say(`Échec : ${e.message}`)),
      reopen: () => api(`/clients/${id}/closure`, { method: 'DELETE' }).then(() => { loadCfg(); loadLogs(); say('Rouvert : le plan d’appel suit à nouveau les horaires'); }).catch((e) => say(`Échec : ${e.message}`)),
      pickSound: (sid: string | null) => setState({ tab: 'snd', up: { kind: 'ann', name: '', replace: sid }, ed: null }),
      removeSound: (sid: string) => api(`/clients/${id}/sounds/${encodeURIComponent(sid)}`, { method: 'DELETE' }).then(() => { loadCfg(); loadLogs(); say('Son supprimé'); }).catch((e) => say(`Échec : ${e.message}`)),
    };
  }, [cfg, c, postes, id, s.draft, loadCfg, loadLogs, say, setState]);

  const SX = useMemo(() => (env ? buildServices(env, s, setState) : null), [env, s, setState]);

  async function sendSound() {
    const f = fileRef.current?.files?.[0];
    if (!f || !s.up?.name?.trim()) { say('Choisis un fichier et donne-lui un nom'); return; }
    if (f.size > 10 * 1024 * 1024) { say('Le fichier dépasse 10 Mo'); return; }
    setState({ upBusy: true });
    try {
      const r = await fetch(`/api/clients/${id}/sounds?kind=${s.up.kind}&name=${encodeURIComponent(s.up.name.trim())}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: f });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || 'Envoi refusé');
      say('Son ajouté'); setState({ up: null }); loadCfg(); loadLogs();
    } catch (e: any) { say(`Échec : ${e.message}`); }
    setState({ upBusy: false });
  }

  const reg = postes?.filter((p) => p.st === 'ok').length ?? 0;
  const total = postes?.filter((p) => p.st !== 'none').length ?? 0;
  const pct = total ? Math.round((reg / total) * 100) : 0;
  const stCls = postes?.some((p) => p.st === 'off') ? 'bad' : postes?.some((p) => p.st === 'fail') ? 'warn' : 'ok';
  const blf = useMemo(() => (postes ?? []).filter((p) => sel && p.lineId !== sel.lineId && p.st !== 'none').slice(0, 6), [postes, sel]);
  if (!me) return null;

  const tab = s.tab as string;
  const G = groupOf(tab);
  const sub = G[3].find((x) => x[0] === tab)!;
  const go = (t: string) => setState({ tab: t, ed: null, hsel: null, psel: null, presFocus: null });
  const isGc = me.kind === 'GC';
  const toPres = (ext: string) => setState({ tab: 'pres', ed: null, psel: null, presFocus: ext });
  // Fiche d'un utilisateur : ses renvois Wazo (immédiats) à côté de la suite du brouillon.
  const uExt = SX?.ed.on && SX.ed.isUser ? String(SX.ed.ext) : '';
  const V = {
    sx: SX, s, set: setState, say, simulate: () => setState((st: any) => ({ sim: (st.sim || 0) + 1 })),
    draft: <Mode k="d" />, fwd: uExt ? <UserForwards key={uExt} id={id} ext={uExt} go={() => toPres(uExt)} /> : null,
  };
  // Suite « si pas de réponse » du brouillon, montrée dans l'écran Présence et renvois.
  const fallback = (ext: string) => {
    const u = SX?.L.users.find((x: any) => String(x.ext) === ext);
    return u ? { l: u.hasFwd ? u.fwd : u.hasVm ? 'Sa messagerie' : 'Rien (l’appel s’arrête)', go: () => { setState({ tab: 'users' }); u.open(); } } : null;
  };
  const palItems: CmdItem[] = [
    ...grFor(isGc).flatMap(([, it]) => it.flatMap(([, gl, , subs]) => subs.map(([t, l]) => ({ kind: 'Partie', t: l, s: l === gl ? undefined : gl, go: () => go(t) })))),
    ...(postes ?? []).map((p) => ({ kind: 'Poste', t: `${p.ext} ${p.who}`, s: [p.model, p.mac].filter(Boolean).join(' · '), go: () => { go('postes'); setSel(p); } })),
    ...(others ?? []).filter((o) => o.id !== id).map((o) => ({ kind: 'Client', t: o.name, s: `${o.partner.name}, ${o.city}`, go: () => { window.location.href = `/clients/${o.id}`; } })),
  ];
  const needsCfg = ['users', 'plan', 'nums', 'hor', 'grp', 'files', 'svi', 'vm', 'vmopt', 'snd', 'backup', 'ov'].includes(tab);
  // Les fiches posées dans la page (fente ied-slot) ne décalent pas le contenu : seul le volet latéral le fait.
  const inlineEd = ['users', 'nums', 'hor', 'grp', 'files', 'svi', 'vm', 'vmopt', 'snd'].includes(tab) || (tab === 'plan' && s.pv !== 'sim');
  const side = (SX?.edOn && !inlineEd) || (tab === 'plan' && s.pv === 'sim');
  const dyn = SX ? `${side ? 'insp' : ''} ${SX.pb.has ? 'haspb' : ''} ${SX.cl.on || SX.cl.panel ? 'hascl' : ''}` : '';

  return (
    <div className={`cl scr cp-${c?.partner.id ?? ''} ${dyn}`} style={pview && c ? ({ ['--acc' as any]: c.partner.color } as React.CSSProperties) : undefined}>
      <nav className="rail" aria-label="Menu Wazo du client">
        <Link href="/" className="sbl" aria-label="Accueil Telora"><Lockup /></Link>
        <Link href={c ? `/?p=${c.partner.id}` : '/'} className="back"><ArrowLeft size={15} />Espace {c?.partner.name ?? ''}</Link>
        <div className="cid"><span className="mg2" style={{ background: c?.partner.color }}>{c?.partner.name.charAt(0) ?? '·'}</span><span><b>{c?.name ?? '…'}</b><small>{c ? <Link href={`/?p=${c.partner.id}&q=${encodeURIComponent(c.city)}`} title={`Les clients de ${c.partner.name} à ${c.city}`}>{c.city}</Link> : null}{(c?.sites?.length ?? 0) > 1 ? ` · ${c!.sites.length} sites` : ''}</small></span></div>
        <CmdButton onClick={openPal} />
        {grFor(me.kind === 'GC').map(([head, items]) => (
          <div key={head} style={{ display: 'contents' }}>
            <p className="rg">{head}</p>
            {items.map(([gid, l, I, subs]) => <button key={gid} className={`mi ${G[0] === gid ? 'on' : ''}`} aria-current={G[0] === gid ? 'page' : undefined} onClick={() => go(subs[0][0])}><I size={16} /><span>{l}</span>{gid === 'locaux' && <span className="beta">BETA</span>}</button>)}
          </div>))}
        <span className="rsp" />
        <UserBlock me={me} />
        <div className="rwz"><WazoPill /></div>
      </nav>

      <div className="cm">
        <div className="chd">
          <div className="chl">
            <div className="cht"><h1>{G[1]}</h1>{G[0] === 'locaux' && <span className="beta">BETA</span>}{sub[2] && <Mode k={sub[2]} />}</div>
            <div className="chs">
              <span className={`chi st-${stCls}`}><span className={`dot ${stCls === 'ok' ? 'ok' : stCls === 'bad' ? 'off' : 'fail'}`} /><span>{postes ? <><span className="num">{reg}</span> postes sur <span className="num">{total}</span> enregistrés</> : 'Lecture des postes…'}</span></span>
              <span className="chi">Numéro principal <b className="mono">{c?.mainNumber ?? '-'}</b></span>
              <span className="chi">Utilisateurs <b className="num">{cfg?.published.users.length ?? '…'}</b></span>
            </div>
          </div>
          <div className="cacts">
            {me.kind === 'GC' && c && <button className="btn internal" onClick={openEdit}><Pencil size={15} />Modifier</button>}
            {me.kind === 'GC' && (c?.synapseUrl
              ? <a className="btn internal" href={c.synapseUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />Synapse</a>
              : <button className="btn internal" disabled title={c?.synapseId ? 'Adresse de Synapse non configurée sur le serveur' : 'Pas encore relié : renseigne son identifiant Synapse dans Modifier'}><ExternalLink size={16} />Synapse</button>)}
            <button className="pvt2" onClick={() => setPview(!pview)}><Eye size={15} />Vue partenaire</button>
          </div>
        </div>
        {edit && c && <div style={{ margin: '0 0 4px' }}><ClientForm partners={edit} initial={{ id: c.id, name: c.name, city: c.city, partnerId: c.partner.id, mainNumber: c.mainNumber ?? '', internalNote: c.internalNote ?? '', synapseId: c.synapseId ?? '' }}
          onCancel={() => setEdit(null)} onDone={(_, m) => { setEdit(null); say(m); loadC(); loadLogs(); }} /></div>}
        {c?.synapseImport && c.synapseImport.warnings?.length > 0 && cfg?.draftBy === 'Synapse' && (
          <details className="syni"><summary><ExternalLink size={15} /><b>Importé de Synapse</b>{c.synapseImport.warnings.length} point{c.synapseImport.warnings.length > 1 ? 's' : ''} à reprendre avant de publier<ChevronRight size={14} className="chv2" /></summary>
            <ul>{c.synapseImport.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></details>)}
        {c?.internalNote && <div className="notei"><Lock size={16} /><b>Note interne GC</b>{c.internalNote}</div>}

        <div className="cb2">
          {SX && <TopBarsView V={V} />}
          {err && !c && <p className="err">{err}</p>}
          {G[3].length > 1 && <SubTabs items={G[3].map((x) => x[0])} cur={tab} onPick={go} render={(t) => { const x = G[3].find((y) => y[0] === t)!; return <>{x[1]}{x[2] && <Mode k={x[2]} short />}</>; }} />}
          {cfg?.draftBy && cfg.draftBy !== me.name && SX?.pb.n > 0 && <p className="mute" style={{ fontSize: 12.5, margin: '-10px 0 14px' }}>Brouillon en cours, modifié en dernier par {cfg.draftBy}.</p>}
          <div className="tab2" key={tab}>
            {tab === 'dir' && c && <Phonebook id={id} say={say} />}
            {tab === 'locaux' && c && <Locaux id={id} postes={postes ?? []} night={night} say={say} onPoste={(ext) => { const p = postes?.find((x) => x.ext === ext); setState({ tab: 'postes' }); if (p) setSel(p); }} />}
            {tab === 'trunks' && c && isGc && <Raccordement id={id} say={say} goSec={() => go('perm')} />}
            {tab === 'perm' && c && isGc && <RiskAllow id={id} say={say} />}
            {tab === 'pres' && c && <Presence id={id} say={say} focusExt={s.presFocus} fallback={fallback} />}
            {tab === 'lines' && c && <Lines id={id} night={night} isGc={me.kind === 'GC'} say={say} onPoste={(ext) => { const p = postes?.find((x) => x.ext === ext); if (p) setSel(p); }} />}
            {OPS_TABS.includes(tab) && tab !== 'dir' && tab !== 'pres' && c && (tab !== 'out' || me.kind === 'GC') && (
              <OpsTab tab={tab} id={id} isGc={me.kind === 'GC'} say={say} onPoste={(ext) => { const p = postes?.find((x) => x.ext === ext); setState({ tab: 'postes' }); if (p) setSel(p); }} />)}
            {needsCfg && !SX && (cfgErr ? <p className="err">{cfgErr}</p> : <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture de la configuration dans Wazo…</p>)}

            {tab === 'ov' && SX && (<>
              <div className="ovg stg">
                <button className="ovc" onClick={() => go('postes')}><span className="ovk"><Phone size={15} />Postes enregistrés</span><b className="num">{postes ? `${reg} / ${total}` : '…'}</b><span className="ovs">Voir les postes <ChevronRight size={13} /></span></button>
                <button className="ovc" onClick={() => go('plan')}><span className="ovk"><GitFork size={15} />Plan d’appel</span><b>{SX.hz.open ? 'Ouvert' : 'Fermé'}</b><span className="ovs">{SX.hz.nowL}</span></button>
                <button className="ovc" onClick={() => go('vm')}><span className="ovk"><Voicemail size={15} />Messageries</span><b className="num">{SX.vmCount}</b><span className="ovs">boîtes vocales</span></button>
                <button className="ovc" onClick={() => SX.pb.toggle()}><span className="ovk"><SlidersHorizontal size={15} />Brouillon</span><b className="num">{SX.pb.n}</b><span className="ovs">changement{SX.pb.n > 1 ? 's' : ''} non publié{SX.pb.n > 1 ? 's' : ''}</span></button>
              </div>
              <div className="ov2"><section className="ovp"><h3 className="sub3">Vérifications</h3><div className="tl stg">
                {SX.pb.probs.length === 0 && <p className="mute">Aucun problème détecté dans la configuration.</p>}
                {SX.pb.probs.slice(0, 5).map((p: any, i: number) => <button key={i} className={`pbq ${p.cls}`} onClick={p.go}><AlertTriangle size={14} /><span>{p.l}</span><ChevronRight size={13} /></button>)}</div></section>
                <section className="ovp"><h3 className="sub3">Dernières modifications</h3><div className="tl stg">
                  {(logs ?? []).slice(0, 4).map((l) => <div className="tle" key={l.id}><span className={`av ${hueOf(l.actorName)}`}>{iniOf(l.actorName)}</span><div><b>{l.action}</b><small><span className="mono">{new Date(l.at).toLocaleString('fr-FR')}</span> · {l.actorName}</small></div></div>)}
                  {logs?.length === 0 && <p className="mute">Rien pour l’instant.</p>}</div></section></div>
              <h3 className="sub3">Raccourcis</h3><div className="ovq">
                <button className="btn" onClick={() => go('users')}><Users size={15} />Gérer les utilisateurs</button>
                <button className="btn" onClick={() => go('hor')}><Clock size={15} />Changer les horaires</button>
                <button className="btn" onClick={() => go('vm')}><Voicemail size={15} />Régler une messagerie</button>
                {SX.cl.off ? <button className="btn clbtn" onClick={SX.cl.toggle}><Lock size={14} />Fermer maintenant</button> : <button className="btn" onClick={SX.cl.reopen}><RefreshCw size={14} />Rouvrir maintenant</button>}
              </div>
            </>)}

            {tab === 'postes' && (<>
              {!postes && !err && <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture de Wazo…</p>}
              {err && <p className="err">{err}</p>}
              {postes && <ProvisioningCard id={id} isGc={me.kind === 'GC'} freeLines={postes.filter((p) => !p.deviceId).map((p) => ({ lineId: p.lineId, ext: p.ext, who: p.who }))} say={say} onDone={loadPostes} />}
              {postes && me.kind === 'GC' && <PhoneSettingsCard id={id} say={say} onDone={loadLogs} />}
              {postes && postes.length === 0 && <p className="mute">Aucune ligne sur ce client pour l’instant.</p>}
              {postes && postes.length > 0 && (
                <div className="tree3">
                  <div className="node t-call root"><span className="ni"><Building2 size={17} /></span><span className="nt"><span className="pk">Client</span><b>{c?.name}</b><small>{reg} sur {total} postes enregistrés</small></span></div>
                  <div className="brs stg"><div className="br3">
                    <div className="node t-route site"><span className="ni"><MapPin size={17} /></span><span className="nt"><span className="pk">Site</span><b>Site principal</b><small>{reg} / {total} enregistrés</small></span></div>
                    <div className="leaves">{postes.map((p) => (
                      <Fragment key={p.lineId}><button className={`node leaf r-${p.st} ${sel?.lineId === p.lineId ? 'sel' : ''}`} onClick={() => setSel(p)}>
                        <span className={`dot ${p.st === 'none' ? '' : p.st}`} /><span className="mono lx">{p.ext}</span>
                        <span className="lw"><b>{p.who}</b><small>{p.model || p.detail}</small></span>
                        {(p.st === 'off' || p.st === 'fail') && <span className="flag"><AlertTriangle size={14} /></span>}
                      </button>
                      {sel?.lineId === p.lineId && <aside className="drawer pcard" aria-label="Détail du poste" ref={pcard}>
          <div className="dwh"><div><span className="big">{sel.ext}</span><h3>{sel.who}</h3><span className="st" style={{ marginTop: 6 }}><span className={`dot ${sel.st}`} />{sel.detail}</span></div>
            <button className="ico" onClick={() => setSel(null)} aria-label="Fermer"><X size={18} /></button></div>
          {sel.deviceId ? (<>
            <button className="bigbtn" disabled={!!busy} onClick={() => act(sel, 'synchronize')}>{busy === 'synchronize' ? <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={17} /></span> : <RefreshCw size={17} />}Resynchroniser le poste</button>
            <button className="btn" disabled={!!busy} onClick={() => act(sel, 'autoprov')}>{busy === 'autoprov' ? <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span> : <RotateCcw size={16} />}Remettre en autoprovision</button>
            <dl className="dl2"><dt>Modèle</dt><dd>{sel.model}</dd><dt>Adresse MAC</dt><dd className="mono">{sel.mac}</dd><dt>Adresse IP</dt><dd className="mono">{sel.ip ?? '-'}</dd><dt>Firmware</dt><dd className="mono">{sel.version || '-'}</dd><dt>Ligne</dt><dd className="mono">SIP {sel.ext}</dd></dl>
            {blf.length > 0 && <div><p className="mute" style={{ fontSize: 12.5, marginBottom: 8 }}>Touches de supervision</p>
              <div className="blfk stg">{blf.map((k) => <span className="bk" key={k.lineId}><span className={`av ${hueOf(k.who)}`}>{iniOf(k.who)}</span>{k.who}<span className={`dot ${k.st}`} /></span>)}</div></div>}
            <DeviceClock id={id} deviceId={sel.deviceId} />
            {me.kind === 'GC' && <DeviceSettings id={id} deviceId={sel.deviceId} say={say} onDone={loadLogs} />}
            {me.kind === 'GC' && <DeviceAccess id={id} deviceId={sel.deviceId} say={say} />}
            {me.kind === 'GC' && <RpsState id={id} deviceId={sel.deviceId} say={say} />}
            {me.kind === 'GC' && <DeviceLifecycle id={id} deviceId={sel.deviceId} mac={sel.mac} ext={sel.ext} say={say} onDone={() => { loadPostes(); loadLogs(); }} />}
          </>) : <p className="mute">Aucun poste physique n’est associé à cette ligne.</p>}
        </aside>}</Fragment>))}</div>
                  </div></div>
                </div>)}
            </>)}

            {SX && tab === 'users' && <UsersView V={V} />}
            {SX && tab === 'plan' && <PlanEditor V={V} night={night} client={id} />}
            {SX && tab === 'nums' && <NumsView V={V} />}
            {SX && tab === 'hor' && <HorView V={V} />}
            {SX && tab === 'grp' && <GrpView V={V} />}
            {SX && tab === 'files' && <FilesView V={V} />}
            {SX && tab === 'svi' && <SviView V={V} />}
            {SX && tab === 'vm' && <VmView V={V} />}

            {SX && tab === 'vmopt' && (SX.vmo ? (<>
              <div className="vohead"><span className="node t-svc"><span className="ni"><Voicemail size={16} /></span><span className="nt"><span className="pk">Boîte réglée</span><b>{SX.vmo.name}</b><small className="mono">Boîte {SX.vmo.ext}</small></span></span>
                <span className="seg vbox">{SX.vmo.pick.map((b: any, i: number) => <button key={i} className={b.cls} onClick={b.pick}>{b.l}</button>)}</span></div>
              <div className={`vog stg ${SX.vmo.chg}`}>
                <section className="vos"><h3><Lock size={15} />Accès</h3><Sw l="Demander le code" sub="Même depuis le poste de la personne" v={SX.vmo.ask} /></section>
                <section className="vos"><h3><Clock size={15} />Messages</h3><Seg l="Messages gardés" o={SX.vmo.maxm} /><Seg l="Langue des annonces" o={SX.vmo.lang} /></section>
                <section className="vos"><h3><ScrollText size={15} />Notifications</h3><Sw l="Copie par e-mail" v={SX.vmo.mail} />
                  {SX.vmo.mailOn && <label className="fl" style={{ padding: '6px 0 10px' }}><span>Adresse qui reçoit les messages</span><input className="in" type="email" value={SX.vmo.email} onChange={SX.vmo.setEmail} placeholder="accueil@exemple.fr" /></label>}
                  <Sw l="Joindre le message audio" sub="Fichier joint à l’e-mail" v={SX.vmo.attach} /><Sw l="Supprimer après l’envoi par e-mail" sub="La boîte reste vide sur le poste" v={SX.vmo.del} /></section>
              </div>
              <div className="voact"><button className="btn" onClick={SX.vmo.edit}><SlidersHorizontal size={15} />Ouvrir la fiche de la boîte</button></div>
            </>) : <p className="mute">Aucune boîte vocale sur ce client.</p>)}

            {SX && tab === 'snd' && (<>
              {s.up && (
                <div className="hbe" style={{ marginBottom: 16 }}>
                  <b>{s.up.replace ? 'Remplacer le fichier' : 'Ajouter un son'}</b>
                  <label className="hti"><span>Nom</span><input className="in" style={{ width: 200 }} value={s.up.name} onChange={(e) => setState({ up: { ...s.up, name: e.target.value } })} placeholder="Fermeture" /></label>
                  <span className="seg">{[['ann', 'Annonce'], ['moh', 'Musique d’attente']].map(([k, l]) => <button key={k} className={s.up.kind === k ? 'on' : ''} onClick={() => setState({ up: { ...s.up, kind: k } })}>{l}</button>)}</span>
                  <input ref={fileRef} type="file" accept="audio/wav,audio/x-wav,.wav" aria-label="Fichier WAV" />
                  <span className="ract"><button className="btn pri" disabled={!!s.upBusy} onClick={sendSound}>{s.upBusy ? <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={15} /></span> : <Upload size={15} />}Envoyer</button>
                    <button className="ib" onClick={() => setState({ up: null })} aria-label="Fermer"><X size={14} /></button></span>
                  <p className="mute" style={{ flexBasis: '100%', margin: 0, fontSize: 12 }}>WAV, 10 Mo au plus.</p>
                </div>)}
              <SndView V={V} />
            </>)}

            {tab === 'jr' && (<>
              {logs && logs.length === 0 && <p className="mute">Aucune action sur ce client pour l’instant.</p>}
              <div className="tl stg">{(logs ?? []).map((l) => (
                <div className="tle" key={l.id}><span className={`av ${l.ok ? hueOf(l.actorName) : 'h0'}`}>{iniOf(l.actorName)}</span>
                  <div><b>{l.action}{l.target ? ` · ${l.target}` : ''}{l.ok ? '' : ' (échec)'}</b><small><span className="mono">{new Date(l.at).toLocaleString('fr-FR')}</span> · {l.actorName}</small></div></div>))}</div>
            </>)}

            {SX && tab === 'backup' && (<>
              <h3 className="sub3 hlph" style={{ marginTop: 0 }}>Publications<Help align="start" label="À propos des versions" text="Chaque publication enregistre une version complète. « Restaurer » la remet dans le brouillon : rien ne change chez Wazo avant de publier." /></h3>
              {SX.vers.length === 0 && <p className="mute">Aucune publication depuis Telora pour l’instant.</p>}
              <div className="vers stg">{SX.vers.map((v: any, i: number) => (
                <div className="ver" key={v.id}><span className="vd" /><div className="vb"><div className="vh"><span><b>{v.what}</b><small>{v.t} · {v.who}</small></span>
                  {i === 0 ? <span className="chip">Version actuelle</span> : <button className="btn vrb" onClick={v.restore}><RotateCcw size={14} />Restaurer</button>}</div>
                  <div className="diffs">{v.diff.map((d: any, j: number) => <span key={j} className={`df ${d.cls}`}><b className="mono">{d.s}</b>{d.l}</span>)}</div></div></div>))}</div>
            </>)}
          </div>
        </div>
      </div>

      {SX && <InspectorView V={V} />}

      <CmdPalette open={pal} onClose={() => setPal(false)} items={palItems} />
      <Toast text={toast} />
    </div>
  );
}

function Sw({ l, sub, v }: { l: string; sub?: string; v: any }) {
  return <div className="vor"><span className="vol"><b>{l}</b>{sub && <small>{sub}</small>}</span><button className={`swo ${v.cls}`} role="switch" aria-checked={v.a} aria-label={l} onClick={v.t}><i /></button></div>;
}
function Seg({ l, o }: { l: string; o: any[] }) {
  return <div className="vor col"><span className="vol"><b>{l}</b></span><span className="seg">{o.map((x, i) => <button key={i} className={x.cls} aria-pressed={x.cur} onClick={x.pick}>{x.l}</button>)}</span></div>;
}

export default function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <AppRoot extra="sc-all br-gc"><ClientView id={id} /></AppRoot>;
}
