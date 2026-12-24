'use client';
import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle, ArrowLeft, BarChart3, ChevronRight, Clock, ExternalLink, GitFork, Home, Info, Loader2, Lock, Pencil, Phone,
  RefreshCw, RotateCcw, Shield, SlidersHorizontal, Star, Upload, Users, Voicemail, X,
  Layers, PackagePlus, Save,
} from '@/components/icons';
import { Sheet } from '@/components/Sheet';
import { api } from '@/lib/api';
import { load, peek, useApi } from '@/lib/cache';
import { useTitle } from '@/lib/title';
import { Toast, useSec, useTheme, useToast } from '@/components/AppRoot';
import { CmdButton, CmdPalette, useCmdK, type CmdItem } from '@/components/CmdPalette';
import { SubTabs, UserBlock } from '@/components/RailParts';
import { useMe, type Partner } from '@/components/Shell';
import { ClientForm } from '@/components/directory/forms';
import { ApplyTemplate, SaveTemplate, TemplateTodo, useTemplates } from '@/components/templates/TemplateSheets';
import { Lockup, WazoPill } from '@/components/Brand';
import { buildServices, hueOf, iniOf } from '@/components/services/engine';
import { OpsTab, OPS_TABS } from '@/components/ops/OpsTab';
import { Phonebook } from '@/components/ops/Phonebook';
import { Raccordement } from '@/components/ops/Raccordement';
import { PreparePoste } from '@/components/ops/PostesTools';
import { InfoClient } from '@/components/ops/InfoClient';
import { syncIsProblem, syncNeedsWatch } from '@/components/ops/ConfigState';
import { PhoneSettingsCard } from '@/components/ops/PostesSettings';
import { InspectorView, TopBarsView } from '@/components/services/views';
import { Mode, type ModeK } from '@/components/Mode';
import { Postes, type Poste } from '@/components/ops/Postes';
import { Diag, type DiagEnv } from '@/components/ops/Diag';
import { EngineLP, HorLP, LP_TABS, NumsLP, type LpTab } from '@/components/lp/EngineLP';
import { LHead, LP, LRow, LSec } from '@/components/lp/ListPanel';
import { Presence } from '@/components/ops/Presence';
import { RiskAllow } from '@/components/ops/RiskAllow';
import type { PersonCtx } from '@/components/services/Person';
import { VmOptions } from '@/components/services/VmOptions';

// Plan des locaux (BETA) : la carte ne se charge que si l'on ouvre l'onglet.
const Locaux = dynamic(() => import('@/components/locaux/Locaux'), {
  ssr: false,
  loading: () => <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Chargement de la carte…</p>,
});

// Les deux écrans en schéma (moteur de dessin lourd) : chargés à part, d'avance dès que la fiche est au repos.
const Wait = () => <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Chargement…</p>;
const loadPlan = () => import('@/components/schema/PlanEditor'), loadLines = () => import('@/components/ops/Lines');
const PlanEditor = dynamic(() => loadPlan().then((m) => m.PlanEditor), { ssr: false, loading: Wait });
const Lines = dynamic(() => loadLines().then((m) => m.Lines), { ssr: false, loading: Wait });

interface Client { id: string; name: string; city: string; mainNumber: string | null; partner: { id: string; name: string; color: string }; internalNote: string | null; synapseId: string | null; synapseUrl: string | null; synapseImport: { at: string; warnings: string[] } | null; sites: { id: string; name: string }[] }
interface Log { id: string; at: string; actorName: string; action: string; target: string | null; ok: boolean }
interface CfgResp { published: any; draft: any | null; draftBy: string | null; draftAt: string | null; versions: { id: string; at: string; actorName: string; changes: { s: string; l: string }[]; interrupted?: boolean; undo?: boolean }[]; draftNotes?: string[]; extra?: string[]; closure: any | null; defaults: any }
type Ic = React.ComponentType<{ size?: number }>;

// Navigation : 9 entrées, rangées par ce que l'on configure. Chaque sous-partie dit si elle part
// dans le brouillon ('d', à publier) ou si elle s'applique tout de suite dans Wazo ('i') ; '' : écran
// de lecture. Un seul écran par réglage. La clé d'une entrée donne aussi sa couleur (designs.css).
type Sub = [string, string, ModeK | ''];
type Entry = [string, string, Ic, Sub[]];
const GR: [string, Entry[]][] = [
  ['Le client', [
    ['ov', 'Vue d’ensemble', Home, [['ov', 'Vue d’ensemble', '']]],
    ['users', 'Utilisateurs', Users, [['users', 'Utilisateurs', 'd'], ['pres', 'Présence et renvois', 'i'], ['filt', 'Filtrage d’appels', 'i']]],
    ['postes', 'Postes', Phone, [['postes', 'Postes', 'i'], ['prov', 'À attribuer', 'i'], ['keys', 'Touches de fonction', 'i'], ['lines', 'Lignes SIP', ''], ['locaux', 'Plan des locaux', '']]],
    ['info', 'Info', Info, [['info', 'Info', 'i']]]]],
  ['Les appels', [
    ['plan', 'Plan d’appel', GitFork, [['plan', 'Chemin des appels', 'd'], ['nums', 'Numéros entrants', 'd'], ['hor', 'Horaires', 'd'], ['grp', 'Groupes', 'd'], ['files', 'Files d’attente', 'd'], ['svi', 'SVI', 'd']]],
    ['sons', 'Sons et messageries', Voicemail, [['vm', 'Boîtes vocales', 'd'], ['snd', 'Musiques et annonces', 'i'], ['vmopt', 'Options des messageries', 'd']]],
    ['serv', 'Services', Star, [['sb', 'Standard', 'i'], ['pick', 'Interception', 'i'], ['conf', 'Conférences', 'i'], ['park', 'Parking', 'i'], ['page', 'Interphone', 'i'], ['dir', 'Annuaire', 'i'], ['fax', 'Fax', ''], ['codes', 'Codes de service', '']]]]],
  ['Le contrôle', [
    ['sec', 'Opérateur et sécurité', Shield, [['trunks', 'Trunks et sorties', 'i'], ['perm', 'Droits d’appel', 'i'], ['block', 'Liste noire', ''], ['alerts', 'Alertes', 'i']]],
    ['act', 'Suivi', BarChart3, [['live', 'En direct', ''], ['cdr', 'Journal d’appels', ''], ['rec', 'Enregistrements', 'i'], ['stats', 'Rapports', ''], ['jr', 'Journal des actions', ''], ['backup', 'Versions', '']]]]],
];
const BETA = new Set(['locaux']);
// Le trunk est réservé aux équipes GC : un partenaire garde l'entrée, sans cette sous-partie.
const grFor = (gc: boolean) => (gc ? GR : GR.map(([h, it]) => [h, it.map(([k, l, i, subs]) => [k, l, i, subs.filter((x) => x[0] !== 'trunks')] as Entry)] as typeof GR[number]));

// Rubrique de chaque sous-partie, connue avant même la lecture du compte.
const SEC = Object.fromEntries(GR.flatMap(([, it]) => it.flatMap(([k, , , subs]) => subs.map((x) => [x[0], k]))));

function ClientView({ id }: { id: string }) {
  const me = useMe();
  const { data: tpls } = useTemplates(me?.kind === 'GC');
  const { night } = useTheme();
  // Lectures en cache : une fiche déjà ouverte (ou lue d'avance au survol dans
  // l'accueil) s'affiche tout de suite, puis se met à jour en arrière-plan.
  const cfgKey = `/clients/${id}/config`;
  const { data: c0, error: cErr, status: cSt, reload: loadC } = useApi<Client>(me ? `/clients/${id}` : null);
  const c = c0 ?? null;
  // Lecture rapprochée tant qu'un envoi attend la relecture du poste : on voit « appliqué » arriver.
  const [watch, setWatch] = useState(false);
  const { data: postes0, error: pErr, reload: loadPostes } = useApi<Poste[]>(me ? `/clients/${id}/postes` : null, { every: watch ? 4000 : 15000 });
  useEffect(() => { setWatch(!!postes0?.some((p) => syncNeedsWatch(p.sync))); }, [postes0]);
  const postes = postes0 ?? null;
  const { data: logs0, reload: loadLogs } = useApi<Log[]>(me ? `/audit?clientId=${id}` : null);
  const logs = logs0 ?? null;
  // En attendant la fiche : nom, ville et partenaire repris de la liste de l'accueil.
  const [row] = useState(() => peek<{ id: string; name: string; city: string; mainNumber: string | null; partner: Client['partner'] }[]>('/clients')?.find((x) => x.id === id) ?? null);
  const hd = c ?? row;
  const [cfg, setCfg] = useState<CfgResp | null>(() => peek<CfgResp>(cfgKey) ?? null);
  const [cfgErr, setCfgErr] = useState('');
  const [sel, setSel0] = useState<Poste | null>(null);
  // Préparation d'un poste : affichée dans le panneau de droite de l'écran Postes, à la place de la fiche.
  const [prep, setPrep] = useState<string | null>(null);
  const setSel: typeof setSel0 = (v) => { setPrep(null); setSel0(v); };
  const prepPanel = (ps: Poste[]) => <>
    <LHead big={<span className="lic big"><PackagePlus size={21} /></span>} kind="Nouveau poste" title={prep} />
    <div className="lbody"><LSec wide><PreparePoste id={id} freeLines={ps.filter((p) => !p.deviceId).map((p) => ({ lineId: p.lineId, ext: p.ext, who: p.who }))} say={say}
      onTitle={(t) => setPrep(t)} onCancel={() => setPrep(null)} onDone={() => { setPrep(null); loadPostes(); loadLogs(); }} /></LSec></div>
  </>;
  useEffect(() => {
    if (prep == null) return;
    requestAnimationFrame(() => document.querySelector('.lpan')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    // En capture : Échap ferme la préparation sans désélectionner le poste affiché avant.
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setPrep(null); } };
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true);
  }, [prep == null]); // eslint-disable-line react-hooks/exhaustive-deps
  const pcard = useRef<HTMLElement>(null);
  const selId = sel?.lineId;
  useEffect(() => {
    if (!selId) return;
    pcard.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setSel(null); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [selId]);
  const [toast, say] = useToast();
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<Partner[] | null>(null);
  // État des écrans « services » : mêmes clés que la maquette.
  // L'écran ouvert vit dans l'adresse (?v=) : actualiser, partager le lien et « Précédent » le retrouvent.
  const v = useSearchParams().get('v');
  const [s, setS] = useState<any>(() => ({ tab: v && SEC[v] ? v : 'ov', view: 'sch', draft: peek<CfgResp>(cfgKey)?.draft ?? null }));
  const seeded = useRef(s.draft);
  const setState = useCallback((u: any) => setS((st: any) => { const p = typeof u === 'function' ? u(st) : u; return p ? { ...st, ...p } : st; }), []);
  const fileRef = useRef<HTMLInputElement>(null);
  // Palette « Aller à » : la liste des clients n'est lue qu'à la première ouverture.
  const [pal, setPal] = useState(false);
  const { data: others } = useApi<{ id: string; name: string; city: string; partner: { name: string } }[]>(pal ? '/clients' : null, { fresh: 60000 });
  const router = useRouter();
  const openPal = useCallback(() => setPal(true), []);
  useCmdK(openPal);
  const saveT = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Modèles d'installation (équipes GC) : volet ouvert, avec le modèle déjà choisi depuis un client vide.
  const [tpl, setTpl] = useState<{ k: 'apply' | 'save'; first?: string } | null>(null);
  // Le serveur part du brouillon enregistré : les derniers changements y sont envoyés d'abord.
  const flush = async () => { if (!saveT.current) return; clearTimeout(saveT.current); saveT.current = null; await api(`/clients/${id}/draft`, { method: 'PUT', body: { data: s.draft } }); };

  // Téléphone : l'entrée active du menu horizontal reste visible.
  useEffect(() => {
    const r = document.querySelector<HTMLElement>('.rail'); const m = r?.querySelector<HTMLElement>('.mi.on');
    if (r && m && r.scrollWidth > r.clientWidth) r.scrollTo({ left: r.scrollLeft + m.getBoundingClientRect().left - r.getBoundingClientRect().left - (r.clientWidth - m.offsetWidth) / 2, behavior: 'smooth' });
  }, [s.tab]);
  // Arrivée depuis la vue du parc (?poste=<équipement>) : ouvre l'écran Postes sur ce poste, une seule fois.
  useEffect(() => {
    const dev = postes && new URLSearchParams(window.location.search).get('poste');
    if (!dev) return;
    window.history.replaceState(null, '', window.location.pathname);
    const p = postes.find((x) => x.deviceId === dev);
    if (p) { setState({ tab: 'postes' }); setSel0(p); }
  }, [postes, setState]);
  useEffect(() => { if (postes) setSel0((x) => (x ? postes.find((y) => y.lineId === x.lineId) ?? null : null)); }, [postes]);
  // `keep` : au premier chargement, ne pas écraser un brouillon déjà touché
  // pendant que la version en cache était affichée.
  const loadCfg = useCallback((keep = false) => load<CfgResp>(cfgKey).then((r) => {
    setCfg(r); setCfgErr('');
    setState((st: any) => (keep && st.draft !== seeded.current ? null : { draft: r.draft }));
  }).catch((e) => setCfgErr(e.message)), [cfgKey, setState]);
  useEffect(() => { if (me) loadCfg(true); }, [me, loadCfg]);
  useEffect(() => { setErr(cSt === 404 ? 'Client introuvable.' : cErr || pErr || ''); }, [cSt, cErr, pErr]);
  const goRef = useRef<(t: string) => void>(() => {});
  // Écran demandé par l'adresse (« Précédent », « Suivant ») : il ne se réécrit pas dans l'historique,
  // sinon deux appuis rapides le mélangent.
  const byUrl = useRef('');
  useEffect(() => {
    const from = byUrl.current; byUrl.current = '';
    if (from === s.tab) return;
    const u = new URL(window.location.href);
    if ((u.searchParams.get('v') ?? 'ov') === s.tab) return;
    if (s.tab === 'ov') u.searchParams.delete('v'); else u.searchParams.set('v', s.tab);
    window.history.pushState(null, '', u.pathname + u.search);
  }, [s.tab]);
  const tabRef = useRef(s.tab); tabRef.current = s.tab;
  useEffect(() => { const t = v && SEC[v] ? v : 'ov'; if (t !== tabRef.current && (new URLSearchParams(window.location.search).get('v') ?? 'ov') === t) { byUrl.current = t; goRef.current(t); } }, [v]);
  useEffect(() => { const t = setTimeout(() => { loadPlan().catch(() => null); loadLines().catch(() => null); }, 1500); return () => clearTimeout(t); }, []);
  const tl = GR.flatMap(([, it]) => it.flatMap(([, , , subs]) => subs)).find((x) => x[0] === s.tab)?.[1];
  useTitle(tl, hd?.name);
  const openEdit = () => api<Partner[]>('/partners').then(setEdit).catch((e) => say(e.message));

  // Environnement du moteur : tout ce qui touche au serveur passe par ici.
  const env = useMemo(() => {
    if (!cfg || !c) return null;
    const PUBC = cfg.published;
    const U = PUBC.users.map((u: any) => ({ ...u, ini: iniOf(u.who), hue: hueOf(u.who), rowCls: '', role: u.email || 'Utilisateur',
      see: () => { const p = postes?.find((x) => x.ext === u.ext); if (p) { setState({ tab: 'postes' }); setSel(p); } } }));
    const persist = (d: any) => {
      if (saveT.current) clearTimeout(saveT.current);
      saveT.current = setTimeout(() => { saveT.current = null; api(`/clients/${id}/draft`, { method: 'PUT', body: { data: d, seen: cfg.draftAt } }).catch((e) => { say(`Brouillon non enregistré : ${e.message}`); if (e.status === 409) loadCfg(); }); }, 600);
    };
    const publish = async (changes: { s: string; l: string }[]) => {
      if (saveT.current) { clearTimeout(saveT.current); saveT.current = null; }
      setState({ pubing: 1, pubErr: '' });
      try {
        await api(`/clients/${id}/draft`, { method: 'PUT', body: { data: s.draft, seen: cfg.draftAt } });
        setTimeout(() => setState((st: any) => (st.pubing === 1 ? { pubing: 2 } : null)), 700);
        const r = await api<{ ok: boolean; error?: string; failed?: string }>(`/clients/${id}/publish`, { method: 'POST', body: { changes } });
        if (!r.ok) { setState({ pubing: 0, pubErr: `${r.failed} (${r.error})` }); await loadCfg(); loadLogs(); return; }
        setState({ pubing: 3 });
        await loadCfg(); loadLogs();
        setState({ pubing: 4, draft: null, undo: null });
        setTimeout(() => setState({ pubing: 0, pubOk: Date.now() }), 1100);
        setTimeout(() => setState((st: any) => (st.pubOk && Date.now() - st.pubOk > 3900 ? { pubOk: 0 } : null)), 5200);
      } catch (e: any) { setState({ pubing: 0, pubErr: e.message }); if (e.status === 409) loadCfg(); }
    };
    return {
      cv: { id, name: c.name, num: c.mainNumber ?? '' }, U, wz: { q: { agents: [], calls: [] } }, PUBC,
      versions: cfg.versions.map((v) => ({ id: v.id, t: new Date(v.at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }), n: v.changes.length, diff: v.changes, who: v.actorName, cut: !!v.interrupted, undo: !!v.undo })),
      closure: cfg.closure, defaults: cfg.defaults, extra: cfg.extra ?? [], persist, publish, say, log: () => undefined,
      discard: () => api(`/clients/${id}/draft`, { method: 'DELETE' }).then(() => { loadCfg(); loadLogs(); say('Brouillon abandonné, retour à la version publiée'); }).catch((e) => say(e.message)),
      restore: async (vid: string, undo: boolean) => {
        // Un enregistrement en attente écraserait la version remise dans le brouillon.
        if (saveT.current) { clearTimeout(saveT.current); saveT.current = null; }
        setState({ vask: null, vbusy: true });
        try {
          const r = await api<{ nothing: boolean }>(`/clients/${id}/versions/${vid}/restore`, { method: 'POST', body: { undo } });
          await loadCfg(); loadLogs();
          setState({ undo: null, ed: null, pubErr: '', pbOpen: false });
          // La barre du brouillon entre en glissant : la liste s'accroche à elle une fois en place.
          if (!r.nothing) setTimeout(() => setState({ pbOpen: true }), 600);
          say(r.nothing ? 'Le client est déjà dans cet état' : 'Remis dans le brouillon, publie pour l’appliquer');
        } catch (e: any) { say(`Échec : ${e.message}`); }
        setState({ vbusy: false });
      },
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
  // Écarts des postes, repris dans « Vérifications » de la vue d'ensemble : un clic ouvre le poste.
  const postWarn = (postes ?? []).flatMap((p) => {
    const open = () => { setState({ tab: 'postes' }); setSel(p); };
    const r: { l: string; cls: string; go: () => void }[] = [];
    if (p.sync?.state === 'echec') r.push({ l: `Poste ${p.ext} ${p.who} : l’envoi de sa configuration a échoué`, cls: 'err', go: open });
    else if (p.sync?.state === 'pas_recharge') r.push({ l: `Poste ${p.ext} ${p.who} : configuration envoyée mais pas rechargée`, cls: 'warn', go: open });
    if (p.st === 'off') r.push({ l: `Poste ${p.ext} ${p.who} : non enregistré`, cls: 'err', go: open });
    return r;
  }).slice(0, 6);
  const stCls = postes?.some((p) => p.st === 'off') ? 'bad' : postes?.some((p) => p.st === 'fail') ? 'warn' : 'ok';
  // Changer d'écran ramène en haut de la page : l'en-tête reste en place, le contenu repart du début.
  useEffect(() => { window.scrollTo({ top: 0 }); }, [s.tab]);
  useSec(SEC[s.tab as string] ?? 'ov');
  if (!me) return null;

  const tab = s.tab as string;
  const isGc = me.kind === 'GC';
  const D = s.draft ?? cfg?.published;
  const empty = !!D && !D.users.some((u: any) => !D.hid.includes(u.key)) && ![D.xu, D.grp, D.files, D.svi].some((l) => l.length) && !D.plan.open;
  const known = D ? [...D.users.filter((u: any) => !D.hid.includes(u.key)).map((u: any) => ({ key: u.key, who: D.uo[u.key]?.who ?? u.who, ext: D.uo[u.key]?.ext ?? u.ext })), ...D.xu.filter((x: any) => !D.users.some((u: any) => u.key === x.key))] : [];
  const applied = async (name: string) => {
    const prev = JSON.parse(JSON.stringify(D)); setTpl(null); await loadCfg(); loadLogs(); say(`Modèle « ${name} » dans le brouillon`);
    setState((st: any) => ({ undo: { d: prev, l: `Modèle ${name}`, n: (st.undo?.n || 0) + 1, cid: id }, undoT: Date.now() })); setTimeout(() => setState((st: any) => (st.undo && Date.now() - (st.undoT || 0) > 6500 ? { undo: null } : null)), 7000);
  };
  const todoDone = (i: number) => { const d = JSON.parse(JSON.stringify(s.draft)); d.tpl.todo.splice(i, 1); env?.persist(d); setState({ draft: d }); };
  const menu = grFor(isGc), entries = menu.flatMap(([, it]) => it);
  const G = entries.find((g) => g[3].some((x) => x[0] === tab)) ?? entries[0];
  const sub = G[3].find((x) => x[0] === tab) ?? G[3][0];
  const go = (t: string) => setState({ tab: t, ed: null, hsel: null, psel: null, keyFocus: null, utab: null, borne: null });
  goRef.current = go;
  // Fiche unique d'une personne : ce qu'elle est dans Wazo (ext null : pas encore publiée) et les écrans voisins.
  const uKey = SX?.ed.on && SX.ed.isUser ? String(s.ed.id) : '';
  const uPub = uKey ? cfg?.published.users.find((u: any) => u.key === uKey) : null;
  // « Pourquoi ça ne sonne pas ? » : la version publiée, et le raccourci vers l'écran qui débloque.
  const dgEnv: DiagEnv | null = cfg && {
    id, cfg: cfg.published, closure: cfg.closure, can: (t) => t === 'pres' || entries.some((g) => g[3].some((x) => x[0] === t)),
    go: (f) => {
      if (f.tab === 'pres') { const u = SX?.L.users.find((x: any) => String(x.ext) === f.id); go('users'); setState({ utab: 'renvois' }); u?.open(); return; }
      if (f.tab === 'postes') { const p = postes?.find((x) => x.ext === f.id); go('postes'); if (p) setSel(p); return; }
      if (f.tab === 'nums') return setState({ tab: 'nums', utab: null, borne: null, ne: f.id ?? '', dpt: '', ed: null, psel: null });
      if (['grp', 'files', 'svi'].includes(f.tab)) return setState({ tab: f.tab, ed: { t: f.tab, id: f.id, dpf: '', del: 0 }, psel: null, dpt: '' });
      go(f.tab);
    },
  };
  const diagOf = (ext: string) => (dgEnv?.cfg.users.some((u) => u.ext === ext) ? <Diag key={ext} env={dgEnv} ext={ext} /> : null);
  // Suite « si pas de réponse » du brouillon, montrée dans l'écran Présence et renvois.
  const fallback = (ext: string) => {
    const u = SX?.L.users.find((x: any) => String(x.ext) === ext);
    return u ? { l: u.hasFwd ? u.fwd : u.hasVm ? 'Sa messagerie' : 'Rien (l’appel s’arrête)', go: () => { setState({ tab: 'users', utab: 'appels' }); u.open(); } } : null;
  };
  const V = {
    sx: SX, s, set: setState, say, simulate: () => setState((st: any) => ({ sim: (st.sim || 0) + 1 })), draft: uKey ? null : <Mode k="d" />,
    person: uKey ? ({ id, isGc, key: uKey, ext: uPub ? String(uPub.ext ?? '') : null, postes, say, onDone: () => { loadPostes(); loadLogs(); }, fallback, go, diag: diagOf,
      onBorne: (borne) => { setSel(null); setState({ tab: 'postes', ed: null, borne }); } } satisfies PersonCtx) : null,
    diag: dgEnv ? (x: { num: string }) => (dgEnv.cfg.nums.some((n) => n.id === x.num) ? <Diag key={x.num} env={dgEnv} num={x.num} /> : null) : null,
  };
  const act = (t: string, go: () => void, s?: string): CmdItem => ({ kind: 'Action', t, s, go });
  const palItems: CmdItem[] = [
    ...(SX ? [act('Ajouter un utilisateur', () => { go('users'); SX.add.user(); }), act('Nouveau groupe', () => { go('grp'); SX.add.grp(); }), act('Nouvelle file d’attente', () => { go('files'); SX.add.files(); }), act('Nouveau SVI', () => { go('svi'); SX.add.svi(); }),
      SX.cl.off ? act('Fermer maintenant', () => { go('plan'); if (!SX.cl.panel) SX.cl.toggle(); }) : act('Rouvrir maintenant', SX.cl.reopen)] : []),
    ...(isGc && postes ? [act('Préparer un poste', () => { go('postes'); setPrep('Préparer un poste'); })] : []),
    ...(isGc && c ? [act('Modifier le client', openEdit)] : []),
    ...menu.flatMap(([, it]) => it.flatMap(([, gl, , subs]) => subs.map(([t, l]) => ({ kind: 'Partie', t: l, s: l === gl ? undefined : gl, go: () => go(t) })))),
    ...(SX?.L.users ?? []).map((u: any) => ({ kind: 'Personne', t: u.who, s: u.ext ? `Poste ${u.ext}` : undefined, go: () => { go('users'); u.open(); } })),
    ...(postes ?? []).map((p) => ({ kind: 'Poste', t: `${p.ext} ${p.who}`, s: [p.model, p.mac].filter(Boolean).join(' · '), go: () => { go('postes'); setSel(p); } })),
    { kind: 'Page', t: 'Parc', s: 'Postes en panne chez tous les clients', go: () => router.push('/parc') },
    { kind: 'Page', t: 'Affichage', s: 'Design, icônes, lecture', go: () => router.push('/affichage') },
    ...(others ?? []).filter((o) => o.id !== id).map((o) => ({ kind: 'Client', t: o.name, s: `${o.partner.name}, ${o.city}`, go: () => router.push(`/clients/${o.id}`) })),
  ];
  const needsCfg = ['users', 'plan', 'nums', 'hor', 'grp', 'files', 'svi', 'vm', 'vmopt', 'snd', 'backup', 'ov'].includes(tab);
  // Les fiches posées dans la page (fente ied-slot) ne décalent pas le contenu : seul le volet latéral le fait.
  const inlineEd = ['users', 'nums', 'hor', 'grp', 'files', 'svi', 'vm', 'vmopt', 'snd'].includes(tab) || (tab === 'plan' && s.pv !== 'sim');
  const side = (SX?.edOn && !inlineEd) || (tab === 'plan' && s.pv === 'sim');
  const dyn = SX ? `${side ? 'insp' : ''} ${SX.pb.has ? 'haspb' : ''} ${SX.cl.on || SX.cl.panel ? 'hascl' : ''}` : '';

  return (
    <div className={`cl scr cp-${c?.partner.id ?? ''} ${dyn}`}>
      <nav className="rail" aria-label="Menu Wazo du client">
        <Link href="/" prefetch className="sbl" aria-label="Accueil Telora"><Lockup /></Link>
        <Link href={hd ? `/?p=${hd.partner.id}` : '/'} prefetch className="back"><ArrowLeft size={15} />Espace {hd?.partner.name ?? ''}</Link>
        <div className="cid"><span className="mg2" style={{ background: hd?.partner.color }}>{hd?.partner.name.charAt(0) ?? '·'}</span><span><b>{hd?.name ?? '…'}</b><small>{hd ? <Link href={`/?p=${hd.partner.id}&q=${encodeURIComponent(hd.city)}`} title={`Les clients de ${hd.partner.name} à ${hd.city}`}>{hd.city}</Link> : null}{(c?.sites?.length ?? 0) > 1 ? ` · ${c!.sites.length} sites` : ''}</small></span></div>
        <CmdButton onClick={openPal} />
        {menu.map(([head, items]) => (
          <div key={head} style={{ display: 'contents' }}>
            <p className="rg">{head}</p>
            {items.map(([gid, l, I, subs]) => <button key={gid} data-h={gid} className={`mi ${G[0] === gid ? 'on' : ''}`} aria-current={G[0] === gid ? 'page' : undefined} onClick={() => go(subs[0][0])}><I size={16} /><span>{l}</span></button>)}
          </div>))}
        <span className="rsp" />
        <UserBlock me={me} />
        <div className="rwz"><WazoPill /></div>
      </nav>

      <main className="cm" id="contenu" tabIndex={-1}>
        <div className="chd">
          <div className="chl">
            <div className="cht"><h1>{G[1]}</h1>{sub[2] && tab !== 'users' && <Mode k={sub[2]} />}</div>
            <div className="chs">
              <span className={`chi st-${stCls}`}><span className={`dot ${stCls === 'ok' ? 'ok' : stCls === 'bad' ? 'off' : 'fail'}`} /><span>{postes ? <><span className="num">{reg}</span> postes sur <span className="num">{total}</span> enregistrés</> : 'Lecture des postes…'}</span></span>
              <span className="chi">Numéro principal <b className="mono">{hd?.mainNumber ?? '-'}</b></span>
              <span className="chi">Utilisateurs <b className="num">{cfg?.published.users.length ?? '…'}</b></span>
            </div>
          </div>
          <div className="cacts">
            {me.kind === 'GC' && c && <button className="btn internal" onClick={openEdit}><Pencil size={15} />Modifier</button>}
            {me.kind === 'GC' && (c?.synapseUrl
              ? <a className="btn internal" href={c.synapseUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />Synapse</a>
              : <button className="btn internal" disabled title={c?.synapseId ? 'Adresse de Synapse non configurée sur le serveur' : 'Pas encore relié : renseigne son identifiant Synapse dans Modifier'}><ExternalLink size={16} />Synapse</button>)}
          </div>
        </div>
        {edit && c && <Sheet title="Modifier le client" onClose={() => setEdit(null)}><ClientForm partners={edit} initial={{ id: c.id, name: c.name, city: c.city, partnerId: c.partner.id, mainNumber: c.mainNumber ?? '', internalNote: c.internalNote ?? '', synapseId: c.synapseId ?? '' }}
          onCancel={() => setEdit(null)} onDone={(_, m) => { setEdit(null); say(m); loadC(); loadLogs(); }} /></Sheet>}
        {c?.synapseImport && c.synapseImport.warnings?.length > 0 && cfg?.draft && (
          <details className="syni"><summary><ExternalLink size={15} /><b>Importé de Synapse</b>{c.synapseImport.warnings.length} point{c.synapseImport.warnings.length > 1 ? 's' : ''} à reprendre avant de publier<ChevronRight size={14} className="chv2" /></summary>
            <ul>{c.synapseImport.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></details>)}
        {tpl && c && D && <Sheet title={tpl.k === 'apply' ? 'Partir d’un modèle' : 'Enregistrer comme modèle'} width={680} onClose={() => setTpl(null)}>
          {tpl.k === 'apply' ? <ApplyTemplate id={id} known={known} empty={empty} first={tpl.first} before={flush} onCancel={() => setTpl(null)} onDone={applied} />
            : <SaveTemplate id={id} name={c.name} before={flush} onCancel={() => setTpl(null)} onDone={(n) => { setTpl(null); say(`Modèle « ${n} » enregistré`); }} />}</Sheet>}
        {c?.internalNote && <div className="notei"><Lock size={16} /><b>Note interne GC</b>{c.internalNote}</div>}

        <div className="cb2">
          {(cfg?.draftNotes?.length ?? 0) > 0 && SX?.pb.n > 0 && (
            <details className="syni" open><summary><RotateCcw size={15} /><b>Retour à une version</b>{cfg!.draftNotes!.length} point{cfg!.draftNotes!.length > 1 ? 's' : ''} à connaître<ChevronRight size={14} className="chv2" /></summary>
              <ul>{cfg!.draftNotes!.map((w, i) => <li key={i}>{w}</li>)}</ul></details>)}
          {SX && <TopBarsView V={V} />}
          {isGc && s.draft?.tpl?.todo?.length > 0 && <TemplateTodo tpl={s.draft.tpl} done={todoDone} />}
          {err && !c && <p className="err">{err}</p>}
          {G[3].length > 1 && <SubTabs items={G[3].map((x) => x[0])} cur={tab} onPick={go} render={(t) => { const x = G[3].find((y) => y[0] === t)!; return <>{x[1]}{BETA.has(t) && <span className="beta">BETA</span>}{x[2] && <Mode k={x[2]} short />}</>; }} />}
          {cfg?.draftBy && cfg.draftBy !== me.name && SX?.pb.n > 0 && <p className="mute" style={{ fontSize: 12.5, margin: '-10px 0 14px' }}>Brouillon en cours, modifié en dernier par {cfg.draftBy}.</p>}
          <div className="tab2" key={tab}>
            {tab === 'info' && c && <InfoClient id={id} isGc={isGc} say={say} onDone={loadLogs} />}
            {tab === 'dir' && c && <Phonebook id={id} say={say} />}
            {tab === 'locaux' && c && <Locaux id={id} postes={postes ?? []} night={night} say={say} onPoste={(ext) => { const p = postes?.find((x) => x.ext === ext); setState({ tab: 'postes' }); if (p) setSel(p); }} />}
            {tab === 'trunks' && c && isGc && <Raccordement id={id} say={say} goSec={() => go('perm')} />}
            {tab === 'perm' && c && isGc && <RiskAllow id={id} say={say} />}
            {tab === 'pres' && c && <Presence id={id} say={say} fallback={fallback} />}
            {tab === 'lines' && c && <Lines id={id} night={night} isGc={me.kind === 'GC'} say={say} onPoste={(ext) => { const p = postes?.find((x) => x.ext === ext); if (p) setSel(p); }} />}
            {OPS_TABS.includes(tab) && tab !== 'dir' && tab !== 'pres' && c && (tab !== 'out' || me.kind === 'GC') && (
              <OpsTab tab={tab} keyFocus={s.keyFocus} id={id} isGc={me.kind === 'GC'} say={say} onPoste={(ext) => { const p = postes?.find((x) => x.ext === ext); setState({ tab: 'postes' }); if (p) setSel(p); }} />)}
            {needsCfg && !SX && (cfgErr ? <p className="err">{cfgErr}</p> : <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture de la configuration dans Wazo…</p>)}

            {tab === 'ov' && SX && (<>
              {isGc && empty && !!tpls?.length && <div className="tpv"><b>Partir d’un modèle</b>{tpls.map((t) => <button key={t.id} className="btn" onClick={() => setTpl({ k: 'apply', first: t.id })}>{t.l}</button>)}</div>}
              <div className="ovg stg">
                <button className="ovc" onClick={() => go('postes')}><span className="ovk"><Phone size={15} />Postes enregistrés</span><b className="num">{postes ? `${reg} / ${total}` : '…'}</b><span className="ovs">{(() => { const n = (postes ?? []).filter((p) => syncIsProblem(p.sync)).length, w = (postes ?? []).filter((p) => p.sync?.state === 'envoye').length;
                  return n ? `${n} poste${n > 1 ? 's' : ''} pas à jour` : w ? `${w} envoi${w > 1 ? 's' : ''} en cours` : 'Voir les postes'; })()} <ChevronRight size={13} /></span></button>
                <button className="ovc" onClick={() => go('plan')}><span className="ovk"><GitFork size={15} />Plan d’appel</span><b>{SX.hz.open ? 'Ouvert' : 'Fermé'}</b><span className="ovs">{SX.hz.nowL}</span></button>
                <button className="ovc" onClick={() => go('vm')}><span className="ovk"><Voicemail size={15} />Messageries</span><b className="num">{SX.vmCount}</b><span className="ovs">boîtes vocales</span></button>
                <button className="ovc" onClick={() => SX.pb.toggle()}><span className="ovk"><SlidersHorizontal size={15} />Brouillon</span><b className="num">{SX.pb.n}</b><span className="ovs">changement{SX.pb.n > 1 ? 's' : ''} non publié{SX.pb.n > 1 ? 's' : ''}</span></button>
              </div>
              <div className="ov2"><section className="ovp"><h3 aria-level={2} className="sub3">Vérifications</h3><div className="tl stg">
                {SX.pb.probs.length === 0 && !postWarn.length && <p className="mute">Aucun problème détecté dans la configuration.</p>}
                {postWarn.map((w, i) => <button key={`p${i}`} className={`pbq ${w.cls}`} onClick={w.go}><AlertTriangle size={14} /><span>{w.l}</span><ChevronRight size={13} /></button>)}
                {SX.pb.probs.slice(0, 5).map((p: any, i: number) => <button key={i} className={`pbq ${p.cls}`} onClick={p.go}><AlertTriangle size={14} /><span>{p.l}</span><ChevronRight size={13} /></button>)}</div></section>
                <section className="ovp"><h3 aria-level={2} className="sub3">Dernières modifications</h3><div className="tl stg">
                  {(logs ?? []).slice(0, 4).map((l) => <div className="tle" key={l.id}><span className={`av ${hueOf(l.actorName)}`}>{iniOf(l.actorName)}</span><div><b>{l.action}</b><small><span className="mono">{new Date(l.at).toLocaleString('fr-FR')}</span> · {l.actorName}</small></div></div>)}
                  {logs?.length === 0 && <p className="mute">Rien pour l’instant.</p>}</div></section></div>
              <h3 aria-level={2} className="sub3">Raccourcis</h3><div className="ovq">
                <button className="btn" onClick={() => go('users')}><Users size={15} />Gérer les utilisateurs</button>
                <button className="btn" onClick={() => go('hor')}><Clock size={15} />Changer les horaires</button>
                <button className="btn" onClick={() => go('vm')}><Voicemail size={15} />Régler une messagerie</button>
                {SX.cl.off ? <button className="btn clbtn" onClick={SX.cl.toggle}><Lock size={14} />Fermer maintenant</button> : <button className="btn" onClick={SX.cl.reopen}><RefreshCw size={14} />Rouvrir maintenant</button>}
                {isGc && !empty && <><button className="btn" onClick={() => setTpl({ k: 'apply' })}><Layers size={15} />Partir d’un modèle</button><button className="btn" onClick={() => setTpl({ k: 'save' })}><Save size={15} />Enregistrer comme modèle</button></>}
              </div>
            </>)}

            {tab === 'postes' && (<>
              {!postes && !err && <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture de Wazo…</p>}
              {err && <p className="err">{err}</p>}
              {postes && isGc && <div className="pcards">
                <PhoneSettingsCard id={id} say={say} onDone={loadLogs} extra={<button className="btn sm2" onClick={() => setPrep('Préparer un poste')}><PackagePlus size={14} />Préparer un poste</button>} /></div>}
              {postes && postes.length === 0 && <p className="mute">Aucune ligne sur ce client pour l’instant.</p>}
              {postes && prep != null && me.kind === 'GC' && postes.length === 0 && <div className="lp"><div className="lpan">{prepPanel(postes)}</div></div>}
              {postes && postes.length > 0 && <Postes id={id} postes={postes} sel={sel} onSel={setSel} isGc={isGc} say={say} borne={s.borne} onDone={() => { loadPostes(); loadLogs(); }}
                prep={prep != null && isGc ? prepPanel(postes) : null} diag={diagOf} onKey={(uuid, pos) => setState({ tab: 'keys', keyFocus: { uuid, pos } })} />}
            </>)}

            {SX && LP_TABS.includes(tab) && tab !== 'snd' && <EngineLP V={V} tab={tab as LpTab} />}
            {SX && tab === 'plan' && <PlanEditor V={V} night={night} client={id} />}
            {SX && tab === 'nums' && <NumsLP V={V} />}
            {SX && tab === 'hor' && <HorLP V={V} />}

            {SX && tab === 'vmopt' && (SX.vmo ? (<>
              <div className="vohead"><span className="node t-svc"><span className="ni"><Voicemail size={16} /></span><span className="nt"><span className="pk">Boîte réglée</span><b>{SX.vmo.name}</b><small className="mono">Boîte {SX.vmo.ext}</small></span></span>
                <span className="seg vbox">{SX.vmo.pick.map((b: any, i: number) => <button key={i} className={b.cls} onClick={b.pick}>{b.l}</button>)}</span></div>
              <VmOptions o={SX.vmo} />
              <div className="voact"><button className="btn" onClick={SX.vmo.edit}><SlidersHorizontal size={15} />Ouvrir la fiche de la boîte</button></div>
            </>) : <p className="mute">Aucune boîte vocale sur ce client.</p>)}

            {SX && tab === 'snd' && (<>
              {s.up && (<Sheet title={s.up.replace ? 'Remplacer le fichier' : 'Ajouter un son'} width={480} onClose={() => setState({ up: null })}>
                <div className="hbe">
                  <b>{s.up.replace ? 'Remplacer le fichier' : 'Ajouter un son'}</b>
                  <label className="hti"><span>Nom</span><input className="in" style={{ width: 200 }} value={s.up.name} onChange={(e) => setState({ up: { ...s.up, name: e.target.value } })} placeholder="Fermeture" /></label>
                  <span className="seg">{[['ann', 'Annonce'], ['moh', 'Musique d’attente']].map(([k, l]) => <button key={k} className={s.up.kind === k ? 'on' : ''} onClick={() => setState({ up: { ...s.up, kind: k } })}>{l}</button>)}</span>
                  <input ref={fileRef} type="file" accept="audio/wav,audio/x-wav,.wav" aria-label="Fichier WAV" />
                  <span className="ract"><button className="btn pri" disabled={!!s.upBusy} onClick={sendSound}>{s.upBusy ? <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={15} /></span> : <Upload size={15} />}Envoyer</button>
                    <button className="ib" onClick={() => setState({ up: null })} aria-label="Fermer"><X size={14} /></button></span>
                  <p className="mute" style={{ flexBasis: '100%', margin: 0, fontSize: 12 }}>WAV, 10 Mo au plus.</p>
                </div></Sheet>)}
              <EngineLP V={V} tab="snd" />
            </>)}

            {tab === 'jr' && (<>
              {logs && logs.length === 0 && <p className="mute">Aucune action sur ce client pour l’instant.</p>}
              {logs && logs.length > 0 && (() => {
                const cur = logs.find((l) => l.id === s.jsel) ?? logs[0];
                return <LP panelKey={cur.id}
                  list={logs.map((l, i) => <LRow key={l.id} i={i} on={l.id === cur.id} onClick={() => setState({ jsel: l.id })} who={l.actorName} title={`${l.action}${l.target ? ` · ${l.target}` : ''}`} sub={`${l.actorName}${l.ok ? '' : ' · échec'}`} subTone={l.ok ? undefined : 'bad'} mono={new Date(l.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} />)}
                  panel={<>
                    <LHead big={<span className={`av big ${l2h(cur)}`}>{iniOf(cur.actorName)}</span>} kind={new Date(cur.at).toLocaleString('fr-FR')} title={cur.action} state={<span className="st"><span className={`dot ${cur.ok ? 'ok' : 'bad'}`} />{cur.ok ? 'Fait' : 'Échec'}</span>} />
                    <div className="lbody"><LSec wide><dl className="lkv"><dt>Action</dt><dd>{cur.action}</dd><dt>Sur</dt><dd>{cur.target || '-'}</dd><dt>Par</dt><dd>{cur.actorName}</dd><dt>Quand</dt><dd>{new Date(cur.at).toLocaleString('fr-FR')}</dd></dl></LSec></div>
                  </>} />;
              })()}
            </>)}

            {SX && tab === 'backup' && (<>
              {SX.vers.length === 0 && <p className="mute">Aucune publication depuis Telora pour l’instant.</p>}
              {SX.vers.length > 0 && (() => {
                const cur = SX.vers.find((v: any) => v.id === s.vsel) ?? SX.vers[0];
                const first = cur === SX.vers[0];
                return <LP panelKey={cur.id}
                  list={SX.vers.map((v: any, i: number) => <LRow key={v.id} i={i} on={v.id === cur.id} onClick={() => setState({ vsel: v.id, vask: null })} icon={<RotateCcw size={17} />} title={v.what} sub={v.who} mono={v.t} dot={v.cut ? 'fail' : i === 0 ? 'ok' : ''} />)}
                  panel={<>
                    <LHead big={<span className="lic big"><RotateCcw size={21} /></span>} kind={`${cur.t} · ${cur.who}`} title={cur.what}
                      state={first && !cur.cut ? <span className="chip">Version actuelle</span> : undefined} />
                    <div className="lbody"><LSec wide><div className="vback">
                      {s.vask === cur.id ? <>
                        <p role="alert">Le brouillon en cours ({SX.pb.n} changement{SX.pb.n > 1 ? 's' : ''}) sera remplacé.</p>
                        <button className="btn pri" onClick={cur.back}><RotateCcw size={14} />Remplacer le brouillon</button>
                        <button className="btn" onClick={() => setState({ vask: null })}>Garder le brouillon</button>
                      </> : <button className="btn pri" disabled={!!s.vbusy || !!s.pubing || ((first || cur.cut) && !cur.undo)} onClick={() => (SX.pb.n > 0 ? setState({ vask: cur.id }) : cur.back())}
                        title={(first || cur.cut) && !cur.undo ? 'L’état d’avant cette publication n’a pas été gardé' : undefined}>
                        {s.vbusy ? <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={14} /></span> : <RotateCcw size={14} />}{first ? 'Annuler cette publication' : cur.cut ? 'Revenir juste avant' : 'Revenir à cette version'}</button>}
                    </div></LSec><LSec wide label="Ce qui a changé"><div className="diffs">{cur.diff.map((d: any, j: number) => <span key={j} className={`df ${d.cls}`}><b className="mono">{d.s}</b>{d.l}</span>)}</div></LSec></div>
                  </>} />;
              })()}
            </>)}
          </div>
        </div>
      </main>

      {SX && !LP_TABS.includes(tab) && <InspectorView V={V} />}

      <CmdPalette open={pal} onClose={() => setPal(false)} items={palItems} />
      <Toast text={toast} />
    </div>
  );
}

const l2h = (l: { ok: boolean; actorName: string }) => (l.ok ? hueOf(l.actorName) : 'h0');

export default function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ClientView id={id} />;
}
