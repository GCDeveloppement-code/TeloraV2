'use client';
// Touches programmables d'un poste : le téléphone dessiné comme un vrai Yealink,
// Grandstream ou Fanvil (touches numérotées de part et d'autre de l'écran, par
// pages de 12), avec ajout, modification, suppression et glisser-déposer entre
// positions. Données et écritures : /clients/:id/funckeys (wazo-confd func keys).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { LP, LRow } from '@/components/lp/ListPanel';
import type { LucideIcon } from 'lucide-react';
import {
  ArrowRightLeft, BellOff, BookUser, Car, Check, ChevronLeft, ChevronRight, CircleDot, CircleHelp, Filter, GripVertical, Hash, Headset, ListOrdered, Loader2, Lock, Megaphone,
  PhoneCall, PhoneForwarded, Plus, RefreshCw, Save, Settings2, Sparkles, SquareParking, Trash2, UserPlus, UserRound, Users, Video, Voicemail, Wrench, X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { hueOf, iniOf } from '@/components/services/engine';
import './keys.css';

type Ref = { id: number; name?: string; who?: string; num?: string; ext?: string; start?: number | null; end?: number | null };
type Refs = { me: number; users: Ref[]; groups: Ref[]; queues: Ref[]; conferences: Ref[]; pagings: Ref[]; parkings: Ref[]; agents: Ref[]; filters: { memberId: number; name: string; who: string }[] };
type Key = { pos: number; inherited: boolean; blf: boolean; label: string; dest: Record<string, any> | null; known: boolean; title: string; sub: string; st: string; self: boolean; blfOk: boolean; native: boolean };
type Phone = { name: string; vendor: string; layout: 'sides' | 'right' | 'touch' | 'dect' | 'none'; left: number; right: number; pages: number; screen: string; dect: boolean; native: boolean; known: boolean };
type Push = { etat: 'envoye' | 'inchange' | 'sans-objet' | 'echec'; detail?: string };
type View = { choices: { uuid: string; who: string; ext: string }[]; sel: { uuid: string; who: string; ext: string; model: string } | null; keys: Key[]; refs: Refs | null; phone: Phone | null; noPhone?: boolean; max: number; labelMax: number; push?: Push; annuaire?: { ajoutes: number; total: number } };
type Form = { pos: number; kind: string; target: string; action: string; exten: string; position: string; label: string; blf: boolean };
type Kind = { k: string; type: string; l: string; d: string; icon: LucideIcon; cat: string; simple?: boolean; action?: string; blf?: boolean };

const CATS = ['Appeler', 'Présence et renvois', 'Pendant un appel', 'Équipe et files', 'Services'];
// Une tuile par usage ; plusieurs tuiles peuvent viser le même type Wazo (service).
const KINDS: Kind[] = [
  { k: 'user', type: 'user', l: 'Collègue', d: 'L’appelle en un appui et montre s’il est en ligne', icon: UserRound, cat: 'Appeler', simple: true, blf: true },
  { k: 'custom', type: 'custom', l: 'Numéro rapide', d: 'Compose un numéro externe ou interne', icon: Hash, cat: 'Appeler', simple: true },
  { k: 'group', type: 'group', l: 'Groupe', d: 'Appelle tous les postes d’un groupe', icon: Users, cat: 'Appeler' },
  { k: 'queue', type: 'queue', l: 'File d’attente', d: 'Appelle une file d’attente', icon: ListOrdered, cat: 'Appeler' },
  { k: 'conference', type: 'conference', l: 'Conférence', d: 'Rejoint une salle de conférence', icon: Video, cat: 'Appeler', simple: true },
  { k: 'paging', type: 'paging', l: 'Interphone', d: 'Parle dans le haut-parleur des postes', icon: Megaphone, cat: 'Appeler', simple: true },
  { k: 'forward', type: 'forward', l: 'Renvoi', d: 'Active ou coupe un renvoi', icon: PhoneForwarded, cat: 'Présence et renvois', simple: true, blf: true },
  { k: 'dnd', type: 'service', action: 'enablednd', l: 'Ne pas déranger', d: 'Plus rien ne sonne sur le poste', icon: BellOff, cat: 'Présence et renvois', simple: true, blf: true },
  { k: 'vm', type: 'service', action: 'vmusermsg', l: 'Messagerie', d: 'Écoute les messages vocaux', icon: Voicemail, cat: 'Présence et renvois', simple: true },
  { k: 'transfer', type: 'transfer', l: 'Transfert', d: 'Transfère l’appel en cours', icon: ArrowRightLeft, cat: 'Pendant un appel', simple: true },
  { k: 'parking', type: 'parking', l: 'Parking', d: 'Gare l’appel en cours', icon: Car, cat: 'Pendant un appel', simple: true },
  { k: 'park_position', type: 'park_position', l: 'Place de parking', d: 'Reprend l’appel garé sur une place', icon: SquareParking, cat: 'Pendant un appel', blf: true },
  { k: 'onlinerec', type: 'onlinerec', l: 'Enregistrer', d: 'Enregistre la conversation en cours', icon: CircleDot, cat: 'Pendant un appel' },
  { k: 'groupmember', type: 'groupmember', l: 'Entrer / sortir d’un groupe', d: 'Se connecter ou se déconnecter d’un groupe', icon: UserPlus, cat: 'Équipe et files', simple: true, blf: true },
  { k: 'agent', type: 'agent', l: 'Agent', d: 'Connexion de l’agent aux files d’attente', icon: Headset, cat: 'Équipe et files', blf: true },
  { k: 'bsfilter', type: 'bsfilter', l: 'Filtrage d’appels', d: 'Active ou coupe le filtrage d’appels', icon: Filter, cat: 'Équipe et files', blf: true },
  { k: 'service', type: 'service', l: 'Autre service', d: 'Interception, annuaire, filtrage...', icon: Settings2, cat: 'Services' },
];
const KIND = Object.fromEntries(KINDS.map((k) => [k.k, k])) as Record<string, Kind>;
const SERVICES: [string, string][] = [['enablednd', 'Ne pas déranger'], ['vmusermsg', 'Consulter la messagerie'], ['enablevm', 'Activer ou couper la messagerie'], ['vmuserpurge', 'Vider la messagerie'],
  ['fwdundoall', 'Annuler tous les renvois'], ['incallfilter', 'Filtrage des appels entrants'], ['callrecord', 'Enregistrer l’appel'], ['pickup', 'Intercepter un appel'],
  ['directoryaccess', 'Annuaire'], ['phonestatus', 'État du poste'], ['recsnd', 'Enregistrer un son']];
const SVC_BLF = new Set(['callrecord', 'enablednd', 'enablevm', 'incallfilter']);
// Types que Wazo sait superviser (voyant) ; pour les autres il coupe la supervision.
const BLF_T = new Set(['agent', 'bsfilter', 'conference', 'custom', 'forward', 'groupmember', 'park_position', 'user']);
const FWD: [string, string][] = [['unconditional', 'Immédiat'], ['busy', 'Si occupé'], ['noanswer', 'Sans réponse']];
const XFER: [string, string][] = [['blind', 'Direct'], ['attended', 'Supervisé']];
const MEMBER: [string, string][] = [['toggle', 'Bascule'], ['join', 'Entrer'], ['leave', 'Sortir']];
const AGENT: [string, string][] = [['toggle', 'Bascule'], ['login', 'Connexion'], ['logout', 'Déconnexion']];
const EXTEN = /^\+?[0-9*]{1,20}$/;
const clean = (s: string) => s.replace(/[\s.\-()]/g, '');

function kindOf(d: Record<string, any> | null): string {
  if (!d) return 'service';
  if (d.type === 'service') return d.service === 'enablednd' ? 'dnd' : d.service === 'vmusermsg' ? 'vm' : 'service';
  return d.type;
}
function blfOk(kind: string, action: string) { const k = KIND[kind]; return k?.type === 'service' ? SVC_BLF.has(k.action ?? action) : BLF_T.has(k?.type ?? ''); }
function formOf(k: Key | null, pos: number): Form {
  if (!k?.dest) return { pos, kind: '', target: '', action: '', exten: '', position: '', label: '', blf: false };
  const d = k.dest; const kind = kindOf(d);
  const target = d.user_id ?? d.group_id ?? d.queue_id ?? d.conference_id ?? d.paging_id ?? d.agent_id ?? d.parking_lot_id ?? d.filter_member_id ?? '';
  return { pos, kind, target: String(target), action: d.action ?? d.forward ?? d.transfer ?? d.service ?? '', exten: d.exten ?? '', position: d.position ? String(d.position) : '', label: k.label, blf: k.blf };
}
// Libellé proposé quand le champ est vide : celui que Telora enverra.
function suggest(f: Form, r: Refs | null): string {
  const by = (l: Ref[] | undefined) => l?.find((o) => String(o.id) === f.target);
  switch (f.kind) {
    case 'user': return by(r?.users)?.who ?? '';
    case 'custom': return clean(f.exten);
    case 'group': case 'groupmember': return by(r?.groups)?.name ?? '';
    case 'queue': return by(r?.queues)?.name ?? '';
    case 'conference': return by(r?.conferences)?.name ?? '';
    case 'paging': return by(r?.pagings)?.name ?? '';
    case 'agent': return by(r?.agents)?.who ?? '';
    case 'parking': return by(r?.parkings)?.name ?? 'Parking';
    case 'park_position': return f.position ? `Place ${f.position}` : '';
    case 'forward': return FWD.find((x) => x[0] === f.action) ? `Renvoi ${FWD.find((x) => x[0] === f.action)![1].toLowerCase()}` : 'Renvoi';
    case 'transfer': return f.action === 'attended' ? 'Transfert supervisé' : 'Transfert direct';
    case 'service': return SERVICES.find((s) => s[0] === f.action)?.[1] ?? '';
    case 'bsfilter': return r?.filters.find((m) => String(m.memberId) === f.target)?.name ?? '';
    default: return KIND[f.kind]?.l ?? '';
  }
}
// Ce que le serveur attend ; il revérifie tout (types, actions et objets du client).
function body(f: Form) {
  const k = KIND[f.kind]; const b: Record<string, unknown> = { type: k.type, blf: f.blf && blfOk(f.kind, f.action) };
  if (f.label.trim()) b.label = f.label.trim();
  if (['user', 'group', 'groupmember', 'queue', 'conference', 'paging', 'agent', 'parking', 'park_position', 'bsfilter'].includes(f.kind)) b.target = Number(f.target);
  if (k.action) b.action = k.action; else if (['groupmember', 'agent', 'forward', 'transfer', 'service'].includes(f.kind)) b.action = f.action;
  if ((f.kind === 'custom' || f.kind === 'forward') && clean(f.exten)) b.exten = clean(f.exten);
  if (f.kind === 'park_position') b.position = Number(f.position);
  return b;
}
function missing(f: Form, r: Refs | null): string | null {
  if (!f.kind) return 'Choisis ce que fait la touche';
  if (['user', 'group', 'groupmember', 'queue', 'conference', 'paging', 'agent', 'parking', 'park_position', 'bsfilter'].includes(f.kind) && !f.target) return 'Choisis la destination';
  if (['groupmember', 'agent', 'forward', 'transfer', 'service'].includes(f.kind) && !f.action) return 'Choisis l’action';
  if (f.kind === 'custom' && !EXTEN.test(clean(f.exten))) return 'Numéro : chiffres, étoile et « + » en tête';
  if (f.kind === 'forward' && f.exten && !EXTEN.test(clean(f.exten))) return 'Numéro de renvoi : chiffres, étoile et « + » en tête';
  if (f.kind === 'park_position') { const p = r?.parkings.find((o) => String(o.id) === f.target); const n = Number(f.position); if (!p || !n || (p.start != null && n < p.start) || (p.end != null && n > p.end)) return 'Choisis une place du parking'; }
  if (/[\x00-\x1f;]/.test(f.label)) return 'Libellé sans point-virgule';
  return null;
}

// Aide à la demande : jamais affichée en permanence, seulement au survol, au focus ou au clic.
function Tip({ t }: { t: string }) {
  return <span className="fktip" tabIndex={0} role="button" aria-label={t} onClick={(e) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.classList.toggle('on'); }}
    onBlur={(e) => e.currentTarget.classList.remove('on')}><CircleHelp size={13} /><span role="tooltip">{t}</span></span>;
}
function Av({ who }: { who: string }) { return <span className={`av ${hueOf(who)}`}>{iniOf(who)}</span>; }
function Seg({ v, set, opts, label }: { v: string; set: (s: string) => void; opts: [string, string][]; label: string }) {
  return <div className="seg" role="radiogroup" aria-label={label}>{opts.map(([k, l]) => <button type="button" key={k} role="radio" aria-checked={v === k} className={v === k ? 'on' : ''} onClick={() => set(k)}>{l}</button>)}</div>;
}
function Pick({ list, v, set, empty, label, fmt }: { list: Ref[]; v: string; set: (s: string) => void; empty: string; label: string; fmt?: (o: Ref) => string }) {
  if (!list.length) return <p className="hint warn">{empty}</p>;
  return <label className="fl"><span>{label}</span><select className="in" value={v} onChange={(e) => set(e.target.value)}><option value="">Choisir</option>
    {list.map((o) => <option key={o.id} value={o.id}>{fmt ? fmt(o) : `${o.name ?? o.who}${o.num || o.ext ? ` · ${o.num ?? o.ext}` : ''}`}</option>)}</select></label>;
}

export function Keys({ id, say }: { id: string; say: (t: string) => void }) {
  const [d, setD] = useState<View | null>(null);
  const [err, setErr] = useState('');
  const [user, setUser] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [f, setF] = useState<Form | null>(null);
  const [page, setPage] = useState(0);
  const [extra, setExtra] = useState(0);
  const [sent, setSent] = useState<Push | null>(null);
  const [chg, setChg] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [hov, setHov] = useState<number | null>(null);
  const [fresh, setFresh] = useState<number | null>(null);
  const [del, setDel] = useState(false);
  const base = `/clients/${id}/funckeys`;

  const load = useCallback((quiet = false) => {
    if (!quiet) setErr('');
    return api<View>(`${base}${user ? `?user=${user}` : ''}`).then((r) => { setD(r); setErr(''); }).catch((e) => setErr(e.message));
  }, [base, user]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setF(null); setPage(0); setExtra(0); setSent(null); }, [user]);

  const byPos = useMemo(() => new Map((d?.keys ?? []).map((k) => [k.pos, k])), [d]);
  const ph = d?.phone ?? null;
  // Touches par page : colonnes de part et d'autre de l'écran, ou grille tactile (3 x 4).
  const PAGE = ph ? (ph.layout === 'touch' ? 12 : Math.max(1, ph.left + ph.right)) : 12;
  const maxUsed = Math.max(0, ...(d?.keys ?? []).map((k) => k.pos));
  const pages = Math.min(Math.ceil((d?.max ?? 120) / PAGE), Math.max(ph?.pages ?? 1, Math.ceil(maxUsed / PAGE), 1) + extra);
  const sel = d?.sel; const refs = d?.refs ?? null;

  async function run(label: string, ok: string, fn: () => Promise<View>, after?: (v: View) => void) {
    setBusy(label);
    try { const r = await fn(); setD(r); setSent(r.push ?? null); after?.(r); say(r.push?.etat === 'envoye' ? `${ok} et envoyée au poste` : r.push?.etat === 'echec' ? `${ok}, mais le poste n’a pas été mis à jour` : r.annuaire ? `${r.annuaire.ajoutes} collègue${r.annuaire.ajoutes > 1 ? 's' : ''} ajouté${r.annuaire.ajoutes > 1 ? 's' : ''} à l’annuaire` : ok); }
    catch (e: any) { say(`Échec : ${e.message}`); }
    setBusy('');
  }
  function open(pos: number) {
    const k = byPos.get(pos) ?? null;
    setF(formOf(k, pos)); setDel(false); setChg(false);
  }
  function upd(p: Partial<Form>) { setF((x) => (x ? { ...x, ...p } : x)); setChg(true); }
  function choose(kind: string) {
    const k = KIND[kind];
    const action = k.action ?? (kind === 'forward' ? 'unconditional' : kind === 'transfer' ? 'blind' : kind === 'groupmember' || kind === 'agent' ? 'toggle' : '');
    upd({ kind, target: '', action, exten: '', position: '', blf: !!k.blf });
  }
  function save() {
    if (!f || !sel) return; const pos = f.pos;
    run('save', byPos.get(pos) ? `Touche ${pos} modifiée` : `Touche ${pos} programmée`, () => api(`${base}/${sel.uuid}/${pos}`, { method: 'PUT', body: body(f) }), () => { setChg(false); flash(pos); });
  }
  function remove() {
    if (!f || !sel) return; const pos = f.pos;
    run('del', `Touche ${pos} supprimée`, () => api(`${base}/${sel.uuid}/${pos}`, { method: 'DELETE' }), () => { setF(null); setDel(false); });
  }
  function move(from: number, to: number) {
    if (!sel || from === to) return;
    const swap = byPos.has(to);
    run('move', swap ? `Touches ${from} et ${to} échangées` : `Touche déplacée en ${to}`, () => api(`${base}/${sel.uuid}/move`, { method: 'POST', body: { from, to } }), (v) => {
      flash(to); setF((x) => (x && (x.pos === from || x.pos === to) ? formOf(v.keys.find((k) => k.pos === to) ?? null, to) : x));
    });
  }
  function flash(pos: number) { setFresh(pos); setTimeout(() => setFresh(null), 900); }

  if (err) return <><Bar onReload={() => load()} /><p className="err">{err}</p></>;
  if (!d) return <><Bar onReload={() => load()} /><p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture dans Wazo…</p></>;
  if (!sel) return <><Bar onReload={() => load()} /><p className="mute empty2">Aucun utilisateur n’a encore de poste.</p></>;
  if (d.noPhone) return <><Bar onReload={() => load()} />
    <div className="flow"><span className="node t-call wide"><span className="ni"><PhoneCall size={17} /></span><span className="nt"><span className="pk">Poste</span>
      <select className="in" value={sel.uuid} onChange={(e) => setUser(e.target.value)} aria-label="Poste à afficher">{d.choices.map((c) => <option key={c.uuid} value={c.uuid}>{c.ext} · {c.who}</option>)}</select>
      <small>Aucun téléphone associé</small></span></span></div>
    <p className="hint warn" role="status"><Lock size={13} />Aucun téléphone associé à ce poste : les touches ne peuvent pas être programmées. Associe d’abord un téléphone.</p></>;

  const cur = f ? byPos.get(f.pos) ?? null : null;
  const shown = hov !== null ? byPos.get(hov) : f ? cur : null;
  const miss = f ? missing(f, refs) : null;
  const ro = !!cur?.inherited;

  // Une touche du téléphone : voyant, icône, libellé et numéro.
  const slot = (pos: number) => {
    const k = byPos.get(pos); const K = k?.dest ? KIND[kindOf(k.dest)] : null; const Ico = K?.icon ?? Wrench;
    const cls = ['fk', k ? 'on' : 'free', f?.pos === pos ? 'sel' : '', over === pos && drag !== pos ? 'over' : '', drag === pos ? 'drag' : '', fresh === pos ? 'fresh' : '', k?.self ? 'self' : '', k?.inherited ? 'inh' : ''].join(' ');
    return (
      <button key={pos} type="button" className={cls} draggable={!!k && !k.inherited && !busy}
        onClick={() => open(pos)} onMouseEnter={() => setHov(pos)} onMouseLeave={() => setHov(null)} onFocus={() => setHov(pos)} onBlur={() => setHov(null)}
        onDragStart={(e) => { setDrag(pos); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(pos)); }}
        onDragEnd={() => { setDrag(null); setOver(null); }}
        onDragOver={(e) => { if (drag !== null && !k?.inherited) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== pos) setOver(pos); } }}
        onDragLeave={() => setOver((o) => (o === pos ? null : o))}
        onDrop={(e) => { e.preventDefault(); const from = drag; setDrag(null); setOver(null); if (from !== null) move(from, pos); }}
        aria-label={k ? `Touche ${pos} : ${k.label || k.title}${k.inherited ? ', vient du modèle partagé' : ''}` : `Touche ${pos} libre : programmer`}>
        <span className="fkn mono">{pos}</span>
        {k ? <>
          <span className={`led ${k.blf ? (k.dest?.type === 'user' ? k.st : 'lit') : ''}`} />
          <span className={`fki t-${K?.cat === 'Appeler' ? 'user' : K?.cat === 'Présence et renvois' ? 'route' : K?.cat === 'Pendant un appel' ? 'svc' : 'call'}`}><Ico size={14} /></span>
          <span className="fkt"><b>{k.label || k.title}</b><small>{k.self ? 'Vers lui-même : à retirer' : k.label && k.label !== k.title ? k.title : k.sub}</small></span>
          {k.inherited ? <Lock size={13} className="fkg" /> : <GripVertical size={14} className="fkg" />}
        </> : <span className="fkadd"><Plus size={14} />Libre</span>}
      </button>);
  };

  const nl = ph?.layout === 'touch' ? 0 : ph?.left ?? PAGE / 2; const nr = ph?.layout === 'touch' ? 0 : ph?.right ?? PAGE / 2;
  const base0 = page * PAGE + 1;
  const left = Array.from({ length: nl }, (_, i) => base0 + i);
  const right = Array.from({ length: nr }, (_, i) => base0 + nl + i);
  const grid = Array.from({ length: PAGE }, (_, i) => base0 + i);
  const dect = !!ph?.dect;
  // Famille visuelle : compact (peu de touches), colonne à droite, touches des deux côtés, tactile.
  const fam = ph?.layout === 'touch' ? 'touch' : ph?.layout === 'sides' || !ph ? 'sides' : ph.right <= 3 ? 'mini' : 'right';
  const visible = KINDS;

  return (<>
    <Bar onReload={() => load(true)}>
      {sent && sent.etat !== 'sans-objet' && <span className={`fksync ${sent.etat}`} role="status"><i />{sent.etat === 'envoye' ? 'Envoyé au poste, rechargement demandé' : sent.etat === 'inchange' ? 'Poste déjà à jour' : 'Poste non mis à jour'}
        {sent.detail && <Tip t={sent.detail} />}</span>}
    </Bar>
    <LP narrow panelKey={sel.uuid} list={d.choices.map((c, i) => <LRow key={c.uuid} i={i} on={c.uuid === sel.uuid} onClick={() => setUser(c.uuid)} who={c.who} title={c.who} mono={c.ext} />)} panel={<div className="kpan">
    <div className="flow">
      <span className="node t-call wide"><span className="ni"><PhoneCall size={17} /></span><span className="nt"><span className="pk">Poste</span>
        <b>{sel.ext} · {sel.who}</b>
        <small>{ph?.name ?? sel.model}{dect ? '' : ` · ${d.keys.length} touche${d.keys.length > 1 ? 's' : ''} programmée${d.keys.length > 1 ? 's' : ''}`}</small></span>
        <button className="btn sm2" disabled={!!busy} onClick={() => run('blf', 'Touches de supervision mises à jour', () => api(`${base}/${sel.uuid}/blf`, { method: 'POST', body: {} }))}>{busy === 'blf' ? <Loader2 size={14} className="spin" /> : dect ? <BookUser size={14} /> : <Sparkles size={14} />}Ajouter les collègues</button>
        <Tip t={dect ? 'Combiné sans fil : pas de touches de supervision. Les collègues sont ajoutés à l’annuaire du combiné.' : 'Une touche de supervision par collègue sur les touches libres. Jamais de touche vers le poste lui-même.'} />
      </span>
    </div>

    <div className={`fkw ${f && !dect ? 'open' : ''}`}>
      <div className={`fkphone m-${ph?.layout ?? 'sides'} s-${ph?.screen ?? 'color'}`}>
        {dect ? (
          <div className="fkdect">
            <div className="fkhand" key={sel.uuid}><i className="fkspk" /><div className="fkscreen" aria-live="polite">
              <div className="fkst"><span className="mono">{sel.ext}</span><span>{ph?.name}</span></div>
              <div className="fkprev idle"><Av who={sel.who} /><b>{sel.who}</b><small className="mono">{sel.ext}</small></div>
              <div className="fkdsk"><span>Annuaire</span><BookUser size={14} /></div>
            </div><div className="fkdn" aria-hidden="true"><i className="g" /><span className="fknav"><i /><i /><i /><i /><b /></span><i className="r" /></div><div className="fkpad" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <i key={i} />)}</div></div>
          <i className="fkcrad" aria-hidden="true" />
          </div>
        ) : (<>
        <div className={`fkchassis fam-${fam}`} key={sel.uuid}>
        <div className={`fkbody ${ph?.layout === 'touch' ? 'touch' : ''} ${nl === 0 && ph?.layout !== 'touch' ? 'one' : ''}`}>
          {nl > 0 && <div className="fkcol">{left.map(slot)}</div>}
          <div className="fkscreen" aria-live="polite">
            <div className="fkst"><span>{sel.who}</span><span className="mono">{sel.ext}</span></div>
            {shown ? (<div className="fkprev" key={shown.pos}>
              <span className="mono fkpp">Touche {shown.pos}</span><b>{shown.label || shown.title}</b><small>{shown.sub}</small>
              {shown.blf && <span className="chip">Supervision</span>}
            </div>) : (<div className="fkprev idle"><Av who={sel.who} /><b>{sel.who}</b><small className="mono">{sel.ext}</small></div>)}
            {ph?.layout === 'touch' && <div className="fkgrid">{grid.map(slot)}</div>}
            <div className="fkpg">
              <button type="button" className="ico" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Page précédente"><ChevronLeft size={16} /></button>
              {Array.from({ length: pages }, (_, i) => <button type="button" key={i} className={`pgd ${i === page ? 'on' : ''}`} onClick={() => setPage(i)} onDragEnter={() => drag !== null && setPage(i)} aria-label={`Page ${i + 1}`} />)}
              <button type="button" className="ico" onClick={() => setPage(page + 1)} disabled={page + 1 >= pages} aria-label="Page suivante"><ChevronRight size={16} /></button>
            </div>
          </div>
          {nr > 0 && <div className="fkcol">{right.map(slot)}</div>}
        </div>
        <div className="fkdeck" aria-hidden="true">
          {fam === 'touch' ? <i className="fkhome" /> : <>
            <svg className="fkhs" viewBox="0 0 120 34"><path d="M6 10c0-5 6-8 14-8h80c8 0 14 3 14 8v4c0 3-3 4-6 4h-14c-3 0-5-2-5-5H31c0 3-2 5-5 5H12c-3 0-6-1-6-4z" /></svg>
            <span className="fkkp">{Array.from({ length: 12 }, (_, i) => <i key={i} />)}</span>
            <span className="fknav"><i /><i /><i /><i /><b /></span></>}
        </div>
        {(fam === 'sides' || fam === 'touch') && <i className="fkstand" aria-hidden="true" />}
        </div>
        <p className="fklg"><span><i className="led ok" />Collègue joignable</span><span><i className="led off" />Hors ligne</span><span><i className="led fail" />À vérifier</span><span><i className="led lit" />Supervision</span><span><Lock size={12} />Modèle partagé</span>
          <Tip t="Clique une touche pour la programmer, glisse-la pour la déplacer. Sur le vrai téléphone, le voyant suit les appels en direct." /></p>
        </>)}
      </div>

      {f && !dect && (<aside className="fkinsp" key={f.pos}>
        <div className="fkih">
          <span className="mono fkpos">{f.pos}</span>
          <div><b>{cur ? 'Modifier la touche' : 'Programmer la touche'}</b><small className={`edst ${chg ? 'chg' : ''}`}><i />{chg ? 'Modifications non enregistrées' : cur ? 'Enregistrée dans Wazo' : 'Touche libre'}</small></div>
          <button type="button" className="ico" onClick={() => setF(null)} aria-label="Fermer"><X size={16} /></button>
        </div>
        {ro && <p className="hint warn"><Lock size={13} />Modèle partagé<Tip t="Cette touche vient du modèle de touches partagé : l’enregistrer ici la remplace pour ce poste seulement." /></p>}
        {cur?.self && <p className="hint err">Vers le poste lui-même</p>}

        <h4 className="fkh4">Type</h4>
        {CATS.map((c) => { const ks = visible.filter((k) => k.cat === c); return ks.length ? (
          <div key={c} className="fkcat"><span className="bl">{c}</span><div className="fktiles">{ks.map((k) => { const I = k.icon; return (
            <button type="button" key={k.k} className={`fktile ${f.kind === k.k ? 'on' : ''}`} onClick={() => choose(k.k)} aria-pressed={f.kind === k.k} title={k.d}>
              <I size={16} /><span>{k.l}</span></button>); })}</div></div>) : null; })}

        {f.kind && (<div className="fkopts" key={f.kind}>
          {f.kind === 'user' && <Pick list={(refs?.users ?? []).filter((u) => u.id !== refs?.me)} v={f.target} set={(t) => upd({ target: t })} label="Collègue" empty="Aucun collègue" />}
          {f.kind === 'custom' && <label className="fl"><span>Numéro à composer</span><input className="in mono" inputMode="tel" value={f.exten} onChange={(e) => upd({ exten: e.target.value })} placeholder="06 12 34 56 78" maxLength={30} autoFocus /></label>}
          {(f.kind === 'group' || f.kind === 'groupmember') && <Pick list={refs?.groups ?? []} v={f.target} set={(t) => upd({ target: t })} label="Groupe" empty="Aucun groupe" />}
          {f.kind === 'groupmember' && <Seg v={f.action} set={(a) => upd({ action: a })} opts={MEMBER} label="Action sur le groupe" />}
          {f.kind === 'queue' && <Pick list={refs?.queues ?? []} v={f.target} set={(t) => upd({ target: t })} label="File d’attente" empty="Aucune file d’attente" />}
          {f.kind === 'conference' && <Pick list={refs?.conferences ?? []} v={f.target} set={(t) => upd({ target: t })} label="Salle" empty="Aucune salle" />}
          {f.kind === 'paging' && <Pick list={refs?.pagings ?? []} v={f.target} set={(t) => upd({ target: t })} label="Interphone" empty="Aucun interphone" />}
          {f.kind === 'agent' && <><Pick list={refs?.agents ?? []} v={f.target} set={(t) => upd({ target: t })} label="Agent" empty="Aucun agent" /><Seg v={f.action} set={(a) => upd({ action: a })} opts={AGENT} label="Action de l’agent" /></>}
          {f.kind === 'forward' && <><Seg v={f.action} set={(a) => upd({ action: a })} opts={FWD} label="Type de renvoi" />
            <label className="fl"><span>Vers le numéro <em className="opt">facultatif</em> <Tip t="Sans numéro, le renvoi reprend celui déjà réglé pour la personne." /></span><input className="in mono" inputMode="tel" value={f.exten} onChange={(e) => upd({ exten: e.target.value })} placeholder="06 12 34 56 78" maxLength={30} /></label></>}
          {f.kind === 'transfer' && <Seg v={f.action} set={(a) => upd({ action: a })} opts={XFER} label="Type de transfert" />}
          {f.kind === 'service' && <label className="fl"><span>Service</span><select className="in" value={f.action} onChange={(e) => upd({ action: e.target.value, blf: SVC_BLF.has(e.target.value) && f.blf })}><option value="">Choisir</option>{SERVICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
          {(f.kind === 'parking' || f.kind === 'park_position') && <Pick list={refs?.parkings ?? []} v={f.target} set={(t) => upd({ target: t, position: '' })} label="Parking" empty="Aucun parking" fmt={(o) => `${o.name}${o.num ? ` · ${o.num}` : ''}${o.start != null ? ` (places ${o.start} à ${o.end})` : ''}`} />}
          {f.kind === 'park_position' && (() => { const p = refs?.parkings.find((o) => String(o.id) === f.target); if (!p || p.start == null || p.end == null) return null; const n = Array.from({ length: Math.min(60, p.end - p.start + 1) }, (_, i) => p.start! + i); return (
            <div className="fl"><span>Place</span><div className="fkplaces">{n.map((x) => <button type="button" key={x} className={`chip pick ${f.position === String(x) ? 'on' : ''}`} onClick={() => upd({ position: String(x) })}>{x}</button>)}</div></div>); })()}
          {f.kind === 'bsfilter' && (refs?.filters.length ? <label className="fl"><span>Filtrage</span><select className="in" value={f.target} onChange={(e) => upd({ target: e.target.value })}><option value="">Choisir</option>{refs.filters.map((m) => <option key={m.memberId} value={m.memberId}>{m.name} · secrétaire {m.who}</option>)}</select></label>
            : <p className="hint warn">Aucun filtrage d’appels</p>)}

          <label className="fl"><span>Libellé sur l’écran du poste <em className="opt">{f.label.length}/{d.labelMax}</em></span>
            <input className="in" value={f.label} onChange={(e) => upd({ label: e.target.value })} placeholder={suggest(f, refs) || 'Libellé'} maxLength={d.labelMax} /></label>
          {blfOk(f.kind, f.action) ? (
            <div className="fkswr"><button type="button" className={`fksw ${f.blf ? 'on' : ''}`} aria-pressed={f.blf} onClick={() => upd({ blf: !f.blf })}>
              <span className="sw3"><i /></span><b>Supervision</b></button><Tip t={f.kind === 'user' ? 'Le voyant de la touche suit le collègue : libre, sonne, en ligne.' : 'Le voyant de la touche s’allume quand la fonction est active.'} /></div>
          ) : null}

          {cur?.native && <span className="chip fknat">Touche native du poste<Tip t="Le poste gère cette fonction lui-même, sans code de fonction composé en coulisse." /></span>}
        </div>)}

        {miss && f.kind && (/Numéro|Libellé/.test(miss) && (f.exten || f.label)) && <p className="fkd warn">{miss}</p>}
        <div className="fkact">
          {cur && !ro && (del
            ? <><button type="button" className="btn dang sm2" disabled={!!busy} onClick={remove}>{busy === 'del' ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}Confirmer</button><button type="button" className="btn ghost sm2" onClick={() => setDel(false)}>Garder</button></>
            : <button type="button" className="btn dan2 sm2" onClick={() => setDel(true)}><Trash2 size={14} />Supprimer</button>)}
          <button type="button" className="btn pri sm2" disabled={!!miss || !!busy || (!chg && !!cur)} onClick={save} title={miss ?? undefined}>{busy === 'save' ? <Loader2 size={14} className="spin" /> : chg || !cur ? <Save size={14} /> : <Check size={14} />}{cur && !chg ? 'Enregistrée' : 'Enregistrer'}</button>
        </div>
      </aside>)}
    </div>
    </div>} />
  </>);
}

function Bar({ onReload, children }: { onReload: () => void; children?: React.ReactNode }) {
  return <div className="opsbar"><span>{children}</span><button className="btn ghost sm2" onClick={onReload} aria-label="Relire dans Wazo"><RefreshCw size={14} />Relire</button></div>;
}
