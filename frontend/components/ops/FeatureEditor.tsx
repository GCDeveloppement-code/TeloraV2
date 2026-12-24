'use client';
// Fiche d'une fonction de service (interception, conférence, parking, interphone,
// filtrage, standard, droit d'appel) : création, modification, suppression.
// Elle se déplie dans la page, sous la barre d'outils (plus de volet latéral).
// Appliqué tout de suite dans Wazo, tracé dans l'historique.
import { askLeave } from '@/components/Ask';
import { useFocusIn } from '@/lib/focus';
import { useEffect, useRef, useState } from 'react';
import { Car, Check, Filter, Headphones, Loader2, Megaphone, Music, PhoneCall, Search, Shield, Trash2, Users, Video, X, Zap } from '@/components/icons';
import { api } from '@/lib/api';
import { hueOf, iniOf } from '@/components/services/engine';
import { Help } from '@/components/Help';
import './features.css';

export type FKind = 'pick' | 'conf' | 'park' | 'page' | 'filt' | 'sb' | 'perm';
export const FEATURE_TAB: Record<string, FKind> = { pick: 'pick', conf: 'conf', park: 'park', page: 'page', filt: 'filt', sb: 'sb', perm: 'perm' };
export const FEATURE_ADD: Record<FKind, string> = {
  pick: 'Nouveau groupe d’interception', conf: 'Nouvelle salle', park: 'Nouveau parking', page: 'Nouvel interphone',
  filt: 'Nouveau filtrage', sb: 'Nouveau standard', perm: 'Nouveau droit d’appel',
};
const ICON = { pick: PhoneCall, conf: Video, park: Car, page: Megaphone, filt: Filter, sb: Headphones, perm: Shield };
const KIND = { pick: 'Interception', conf: 'Conférence', park: 'Parking', page: 'Interphone', filt: 'Filtrage d’appels', sb: 'Standard', perm: 'Droit d’appel' };

interface Person { uuid: string; who: string; ext: string }
interface Choices { users: Person[]; groups: { id: number; uuid: string; name: string; ext: string }[]; outcalls: { id: number; name: string }[]; moh: { name: string; label: string }[]; strategies: { k: string; l: string }[]; sources: { k: string; l: string }[]; gc: boolean }
type F = Record<string, any>;

const EMPTY: Record<FKind, F> = {
  pick: { name: '', enabled: true, users: [], groups: [], targets: [], targetGroups: [] },
  conf: { name: '', ext: '', pin: '', adminPin: '', max: 0, record: false, announce: true, moh: '' },
  park: { name: 'Parking', ext: '', slotsStart: '', slotsEnd: '', timeout: 45, moh: '' },
  page: { name: '', ext: '', duplex: false, announce: true, enabled: true, users: [], targets: [] },
  filt: { name: '', strategy: 'all-surrogates-then-all-recipients', source: 'all', timeout: 15, enabled: true, users: [], targets: [] },
  sb: { name: 'Standard', timeout: 30, moh: '', users: [] },
  perm: { name: '', mode: 'deny', patterns: [], pin: '', enabled: true, users: [], groups: [], outcalls: [] },
};

function People({ all, sel, set, one, exclude = [] }: { all: Person[]; sel: string[]; set: (v: string[]) => void; one?: boolean; exclude?: string[] }) {
  const [q, setQ] = useState('');
  const n = q.trim().toLowerCase();
  const list = all.filter((p) => !exclude.includes(p.uuid) && (!n || p.who.toLowerCase().includes(n) || p.ext.includes(n)));
  const toggle = (u: string) => set(one ? (sel[0] === u ? [] : [u]) : sel.includes(u) ? sel.filter((x) => x !== u) : [...sel, u]);
  return (
    <div className="fpeople">
      {all.length > 8 && <label className="fsearch"><Search size={14} /><input className="in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom ou numéro" aria-label="Chercher une personne" /></label>}
      <div className="kchips fgrid">
        {list.map((p) => (
          <button type="button" key={p.uuid} className={`chip pick ${sel.includes(p.uuid) ? 'on' : ''}`} aria-pressed={sel.includes(p.uuid)} onClick={() => toggle(p.uuid)}>
            <span className={`av ${hueOf(p.who)}`}>{iniOf(p.who)}</span>{p.who}{p.ext && <small className="mono">{p.ext}</small>}{sel.includes(p.uuid) && <Check size={13} />}
          </button>))}
        {list.length === 0 && <span className="mute">Personne</span>}
      </div>
    </div>
  );
}
function Picks<T extends { id: number }>({ all, sel, set, label }: { all: T[]; sel: number[]; set: (v: number[]) => void; label: (x: T) => string }) {
  if (!all.length) return <span className="mute">Aucun</span>;
  return <div className="kchips">{all.map((g) => <button type="button" key={g.id} className={`chip pick ${sel.includes(g.id) ? 'on' : ''}`} aria-pressed={sel.includes(g.id)} onClick={() => set(sel.includes(g.id) ? sel.filter((x) => x !== g.id) : [...sel, g.id])}>{label(g)}</button>)}</div>;
}
function Seg({ v, set, o, label }: { v: any; set: (x: any) => void; o: [any, string][]; label: string }) {
  return <span className="seg" role="group" aria-label={label}>{o.map(([k, l]) => <button type="button" key={String(k)} className={v === k ? 'on' : ''} aria-pressed={v === k} onClick={() => set(k)}>{l}</button>)}</span>;
}
function Field({ l, children, help }: { l: string; children: React.ReactNode; help?: string }) {
  return <label className="fl"><span>{l}{help && <Help align="start" size={13} label={l} text={help} />}</span>{children}</label>;
}

export function FeatureEditor({ id, kind, fid, onClose, onDone, say }: { id: string; kind: FKind; fid: string | null; onClose: () => void; onDone: () => void; say: (t: string) => void }) {
  const [c, setC] = useState<Choices | null>(null);
  const [f, setF] = useState<F | null>(fid ? null : { ...EMPTY[kind] });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [sure, setSure] = useState(false);
  const [pat, setPat] = useState('');
  const base = `/clients/${id}/features`;
  const Ic = ICON[kind];
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<Choices>(`${base}/choices`).then(setC).catch((e) => setErr(e.message));
    if (fid) api<F>(`${base}/${kind}/${fid}`).then(setF).catch((e) => setErr(e.message));
  }, [base, kind, fid]);
  // Amène la fiche dans la vue à son ouverture.
  useEffect(() => { box.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [kind, fid]);
  useFocusIn(box, !!f, false);
  // Des changements commencés : la question est posée avant de fermer.
  const dirty = useRef(false);
  const quit = async () => { if (!dirty.current || await askLeave()) onClose(); };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); quit(); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]); // eslint-disable-line react-hooks/exhaustive-deps

  const up = (p: F) => { dirty.current = true; setF((x) => ({ ...x, ...p })); setErr(''); };
  const users = c?.users ?? [];
  const title = fid ? (f?.name || KIND[kind]) : FEATURE_ADD[kind];
  const lockAllow = kind === 'perm' && c && !c.gc;

  async function save() {
    if (!f) return;
    setBusy('save'); setErr('');
    const body: F = { ...f };
    delete body.id;
    for (const k of ['max', 'timeout']) if (body[k] === '' || body[k] === null) delete body[k]; else if (body[k] !== undefined) body[k] = Number(body[k]);
    try {
      await api(fid ? `${base}/${kind}/${fid}` : `${base}/${kind}`, { method: fid ? 'PUT' : 'POST', body });
      say(fid ? `${KIND[kind]} enregistré` : `${KIND[kind]} créé`); onDone(); onClose();
    } catch (e: any) { setErr(e.message); }
    setBusy('');
  }
  async function del() {
    if (!sure) { setSure(true); return; }
    setBusy('del');
    try { await api(`${base}/${kind}/${fid}`, { method: 'DELETE' }); say(`${KIND[kind]} supprimé`); onDone(); onClose(); }
    catch (e: any) { setErr(e.message); setSure(false); }
    setBusy('');
  }
  const addPat = () => { const p = pat.trim().replace(/\s/g, ''); if (p && !(f?.patterns ?? []).includes(p)) up({ patterns: [...(f?.patterns ?? []), p] }); setPat(''); };

  const panel = (
    <div className="ied" ref={box}><div className="edw fedw">
      <aside className="edp" role="region" aria-labelledby="fedt">
        <header className="edh">
          <span className="ni big"><Ic size={19} /></span>
          <div className="edtt"><span className="pk">{KIND[kind]}</span><h2 id="fedt">{title}</h2></div>
          <button className="ico" onClick={quit} aria-label="Fermer"><X size={18} /></button>
        </header>
        {!f || !c ? <div className="edb"><p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture dans Wazo…</p>{err && <p className="hint err" role="alert">{err}</p>}</div> : (
          <div className="edb stg">
            <section className="eds">
              <div className="edg">
                <Field l="Nom"><input className="in" value={f.name} onChange={(e) => up({ name: e.target.value })} autoFocus={!fid} maxLength={128} /></Field>
                {(kind === 'conf' || kind === 'park') && <Field l={kind === 'conf' ? 'Numéro de la salle' : 'Numéro du parking'}><input className="in mono" inputMode="numeric" value={f.ext} onChange={(e) => up({ ext: e.target.value.replace(/\D/g, '') })} placeholder={kind === 'conf' ? '800' : '700'} /></Field>}
                {kind === 'page' && <Field l="Numéro" help="Les postes composent le code interphone suivi de ce numéro."><input className="in mono" inputMode="numeric" value={f.ext} onChange={(e) => up({ ext: e.target.value.replace(/\D/g, '') })} placeholder="1" /></Field>}
              </div>
              {['pick', 'page', 'filt', 'perm'].includes(kind) && <div className="frow"><Seg label="État" v={f.enabled !== false} set={(v) => up({ enabled: v })} o={[[true, 'Actif'], [false, 'Désactivé']]} /></div>}
            </section>

            {kind === 'pick' && (<>
              <section className="eds"><h3 aria-level={2}><Zap size={15} />Peuvent intercepter</h3><People all={users} sel={f.users} set={(v) => up({ users: v })} />
                {c.groups.length > 0 && <div className="fsub"><span className="fsl">Groupes</span><Picks all={c.groups} sel={f.groups} set={(v) => up({ groups: v })} label={(g) => g.name} /></div>}</section>
              <section className="eds"><h3 aria-level={2}><PhoneCall size={15} />Postes interceptables</h3><People all={users} sel={f.targets} set={(v) => up({ targets: v })} />
                {c.groups.length > 0 && <div className="fsub"><span className="fsl">Groupes</span><Picks all={c.groups} sel={f.targetGroups} set={(v) => up({ targetGroups: v })} label={(g) => g.name} /></div>}</section>
            </>)}

            {kind === 'conf' && (<section className="eds"><h3 aria-level={2}><Shield size={15} />Accès</h3>
              <div className="edg">
                <Field l="Code d’accès"><input className="in mono" inputMode="numeric" value={f.pin} onFocus={() => f.pin === '••••' && up({ pin: '' })} onChange={(e) => up({ pin: e.target.value.replace(/\D/g, '') })} placeholder="Aucun" /></Field>
                <Field l="Code animateur" help="Celui qui le compose anime la salle : il peut couper le micro des autres participants."><input className="in mono" inputMode="numeric" value={f.adminPin} onFocus={() => f.adminPin === '••••' && up({ adminPin: '' })} onChange={(e) => up({ adminPin: e.target.value.replace(/\D/g, '') })} placeholder="Aucun" /></Field>
                <Field l="Participants au plus"><input className="in mono" inputMode="numeric" value={f.max || ''} onChange={(e) => up({ max: Number(e.target.value.replace(/\D/g, '') || 0) })} placeholder="Sans limite" /></Field>
              </div>
              <div className="frow"><Seg label="Annonces" v={!!f.announce} set={(v) => up({ announce: v })} o={[[true, 'Annoncer les arrivées'], [false, 'Arrivées silencieuses']]} /></div>
              <div className="frow"><Seg label="Enregistrement" v={!!f.record} set={(v) => up({ record: v })} o={[[false, 'Pas d’enregistrement'], [true, 'Salle enregistrée']]} /></div>
            </section>)}

            {kind === 'park' && (<section className="eds"><h3 aria-level={2}><Car size={15} />Places</h3>
              <div className="edg">
                <Field l="Première place"><input className="in mono" inputMode="numeric" value={f.slotsStart} onChange={(e) => up({ slotsStart: e.target.value.replace(/\D/g, '') })} placeholder="701" /></Field>
                <Field l="Dernière place"><input className="in mono" inputMode="numeric" value={f.slotsEnd} onChange={(e) => up({ slotsEnd: e.target.value.replace(/\D/g, '') })} placeholder="710" /></Field>
                <Field l="Retour après (s)" help="Un appel garé et oublié revient sur le poste qui l’a garé."><input className="in mono" inputMode="numeric" value={f.timeout ?? ''} onChange={(e) => up({ timeout: e.target.value.replace(/\D/g, '') })} /></Field>
              </div>
            </section>)}

            {kind === 'page' && (<>
              <section className="eds"><h3 aria-level={2}><Megaphone size={15} />Peuvent annoncer</h3><People all={users} sel={f.users} set={(v) => up({ users: v })} /></section>
              <section className="eds"><h3 aria-level={2}><Users size={15} />Postes qui reçoivent</h3><People all={users} sel={f.targets} set={(v) => up({ targets: v })} />
                <div className="frow"><Seg label="Réponse" v={!!f.duplex} set={(v) => up({ duplex: v })} o={[[false, 'Haut-parleur seul'], [true, 'Les postes peuvent répondre']]} /></div>
                <div className="frow"><Seg label="Bip" v={!!f.announce} set={(v) => up({ announce: v })} o={[[true, 'Bip avant l’annonce'], [false, 'Sans bip']]} /></div></section>
            </>)}

            {kind === 'filt' && (<>
              <section className="eds"><h3 aria-level={2}><Filter size={15} />Appels filtrés de</h3><People all={users} sel={f.targets} set={(v) => up({ targets: v })} one /></section>
              <section className="eds"><h3 aria-level={2}><Users size={15} />Assistants</h3><People all={users} sel={f.users} set={(v) => up({ users: v })} exclude={f.targets} /></section>
              <section className="eds"><h3 aria-level={2}><PhoneCall size={15} />Sonnerie</h3>
                <div className="fopts">{c.strategies.map((s) => <button type="button" key={s.k} className={`fopt ${f.strategy === s.k ? 'on' : ''}`} aria-pressed={f.strategy === s.k} onClick={() => up({ strategy: s.k })}>{s.l}</button>)}</div>
                <div className="edg" style={{ marginTop: 12 }}>
                  <Field l="Quels appels"><select className="in" value={f.source} onChange={(e) => up({ source: e.target.value })}>{c.sources.map((s) => <option key={s.k} value={s.k}>{s.l}</option>)}</select></Field>
                  <Field l="Délai assistants (s)"><input className="in mono" inputMode="numeric" value={f.timeout ?? ''} onChange={(e) => up({ timeout: e.target.value.replace(/\D/g, '') })} /></Field>
                </div></section>
            </>)}

            {kind === 'sb' && (<section className="eds"><h3 aria-level={2}><Headphones size={15} />Opératrices</h3><People all={users} sel={f.users} set={(v) => up({ users: v })} />
              <div className="edg" style={{ marginTop: 12 }}><Field l="Sonnerie (s)"><input className="in mono" inputMode="numeric" value={f.timeout ?? ''} onChange={(e) => up({ timeout: e.target.value.replace(/\D/g, '') })} /></Field></div></section>)}

            {kind === 'perm' && (<>
              <section className="eds"><h3 aria-level={2}><Shield size={15} />Règle</h3>
                <div className="frow"><Seg label="Effet" v={f.mode} set={(v) => up({ mode: v })} o={lockAllow ? [['deny', 'Bloque']] : [['deny', 'Bloque'], ['allow', 'Autorise']]} /></div>
                <div className="fpat">
                  <div className="kchips">{(f.patterns ?? []).map((p: string) => <span key={p} className="chip pers mono">{p}<button type="button" className="x" onClick={() => up({ patterns: f.patterns.filter((x: string) => x !== p) })} aria-label={`Retirer ${p}`}><X size={12} /></button></span>)}</div>
                  <div className="fpadd"><input className="in mono" value={pat} onChange={(e) => setPat(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPat(); } }} placeholder="_00." aria-label="Numéro ou motif" />
                    <button type="button" className="btn" onClick={addPat} disabled={!pat.trim()}>Ajouter</button>
                    <Help align="end" size={13} label="Motifs" text="Un numéro exact (0899123456) ou un motif Wazo : _ au début, X pour un chiffre, . pour la suite. Exemple : _00. pour tout l’international." /></div>
                </div>
                <div className="kchips fquick">{[['_00.', 'International'], ['_08[019].', 'Surtaxés'], ['_06.', 'Mobiles 06'], ['_07.', 'Mobiles 07']].map(([p, l]) => <button type="button" key={p} className="chip add" onClick={() => !(f.patterns ?? []).includes(p) && up({ patterns: [...(f.patterns ?? []), p] })}>{l}</button>)}</div>
                <div className="edg" style={{ marginTop: 12 }}><Field l="Mot de passe" help="Facultatif : à composer pour passer outre la règle."><input className="in mono" value={f.pin} onFocus={() => f.pin === '••••' && up({ pin: '' })} onChange={(e) => up({ pin: e.target.value.replace(/[^0-9#*]/g, '') })} placeholder="Aucun" /></Field></div>
              </section>
              <section className="eds"><h3 aria-level={2}><Users size={15} />S’applique à</h3><People all={users} sel={f.users} set={(v) => up({ users: v })} />
                {c.groups.length > 0 && <div className="fsub"><span className="fsl">Groupes</span><Picks all={c.groups} sel={f.groups} set={(v) => up({ groups: v })} label={(g) => g.name} /></div>}
                {c.outcalls.length > 0 && <div className="fsub"><span className="fsl">Sorties</span><Picks all={c.outcalls} sel={f.outcalls} set={(v) => up({ outcalls: v })} label={(o) => o.name} /></div>}</section>
            </>)}

            {(kind === 'conf' || kind === 'park' || kind === 'sb') && c.moh.length > 0 && (
              <section className="eds"><h3 aria-level={2}><Music size={15} />Musique d’attente</h3>
                <select className="in" value={f.moh ?? ''} onChange={(e) => up({ moh: e.target.value })} aria-label="Musique d’attente"><option value="">Par défaut</option>{c.moh.map((m) => <option key={m.name} value={m.name}>{m.label}</option>)}</select></section>)}
            {err && <p className="hint err" role="alert">{err}</p>}
          </div>
        )}
        <footer className="edf"><div className="edfr">
          {fid && <button className={`btn ${sure ? 'danger' : 'ghost'}`} onClick={del} disabled={!!busy || !f}>{busy === 'del' ? <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={15} /></span> : <Trash2 size={15} />}{sure ? 'Confirmer la suppression' : 'Supprimer'}</button>}
          <span className="xsp" />
          <button className="btn ghost" onClick={onClose}>Annuler</button>
          <button className="btn pri" onClick={save} disabled={!!busy || !f || !f.name?.trim()}>{busy === 'save' ? <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={15} /></span> : <Check size={15} />}{fid ? 'Enregistrer' : 'Créer'}</button>
        </div></footer>
      </aside>
    </div></div>
  );
  return panel;
}
