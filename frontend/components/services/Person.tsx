'use client';
// Fiche unique d'une personne : ses appels, son poste, ses touches, ses renvois, sa
// messagerie et ses droits au même endroit. Chaque onglet réutilise l'écran qui existe
// déjà ; le badge dit s'il écrit dans le brouillon ou tout de suite dans Wazo.
import './person.css';
import { useRef, useState } from 'react';
import { ChevronRight, Filter, Grid3x3, Loader2, Phone, PhoneForwarded, PhoneIncoming, Shield, TriangleAlert, Voicemail } from '@/components/icons';
import { api } from '@/lib/api';
import { setData, useApi } from '@/lib/cache';
import { LSec } from '@/components/lp/ListPanel';
import { Mode, type ModeK } from '@/components/Mode';
import { Keys } from '@/components/ops/Keys';
import { PosteFiche, type Poste } from '@/components/ops/Postes';
import { Inspector, type Board } from '@/components/ops/Presence';
import { InspectorView } from './views';
import { VmMessages } from './VmMessages';
import { Sw, VmOptions } from './VmOptions';

export type PTab = 'appels' | 'poste' | 'touches' | 'renvois' | 'messagerie' | 'droits';
export const PTABS: [PTab, string, React.ComponentType<{ size?: number }>, ModeK][] = [
  ['appels', 'Appels', PhoneIncoming, 'd'], ['poste', 'Poste', Phone, 'i'], ['touches', 'Touches', Grid3x3, 'i'],
  ['renvois', 'Renvois', PhoneForwarded, 'i'], ['messagerie', 'Messagerie', Voicemail, 'd'], ['droits', 'Droits', Shield, 'i'],
];
export const ptabOf = (s: any): PTab => (PTABS.some((x) => x[0] === s.utab) ? s.utab : 'appels');
export const pmode = (t: PTab): ModeK => PTABS.find((x) => x[0] === t)![3];

// Ce que la page donne à la fiche : la personne telle qu'elle est dans Wazo, et les écrans voisins.
export interface PersonCtx {
  diag?: (ext: string, extra?: React.ReactNode) => React.ReactNode;
  id: string; isGc: boolean; key: string; ext: string | null; postes: Poste[] | null; say: (t: string) => void; onDone: () => void;
  fallback: (ext: string) => { l: string; go: () => void } | null; onBorne: (deviceId: string) => void; go: (tab: string) => void;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
const Wait = () => <p className="loading pf-w"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture dans Wazo…</p>;

export function Person({ V, path }: { V: any; path: React.ReactNode }) {
  const c = V.person as PersonCtx, tab = ptabOf(V.s);
  const [pos, setPos] = useState<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const pick = (t: PTab) => { setPos(null); V.set({ utab: t }); };
  const bkey = `/clients/${c.id}/ops/pres/board`;
  const { data: b, error: bErr } = useApi<Board>(c.ext != null ? bkey : null);
  const p = b?.people.find((x) => x.uuid === c.key) ?? b?.people.find((x) => !!c.ext && String(x.ext) === c.ext) ?? null;
  const uuid = UUID.test(c.key) ? c.key : p?.uuid ?? null;
  const mine = (c.postes ?? []).filter((x) => (uuid && x.userUuid ? x.userUuid === uuid : !!c.ext && x.ext === c.ext));

  const fw = p ? (p.dnd ? 'Ne pas déranger activé' : p.fwd.unconditional.enabled ? `Renvoi immédiat vers ${p.fwd.unconditional.dest?.label ?? '?'}` : '') : '';
  const cond = !!p && (p.fwd.busy.enabled || p.fwd.noanswer.enabled);
  const dot: Partial<Record<PTab, [string, string]>> = {
    ...(mine.some((x) => x.st === 'off') ? { poste: ['bad', 'non enregistré'] as [string, string] } : mine.some((x) => x.st === 'fail') ? { poste: ['warn', 'à vérifier'] as [string, string] } : {}),
    ...(p?.warn ? { renvois: ['warn', 'à vérifier'] as [string, string] } : fw || cond ? { renvois: ['acc', 'actif'] as [string, string] } : {}),
  };
  function key(e: React.KeyboardEvent) {
    const i = PTABS.findIndex((x) => x[0] === tab), n = PTABS.length;
    const j = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (j < 0) return;
    e.preventDefault(); pick(PTABS[j][0]);
    bar.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[j]?.focus();
  }

  const body = () => {
    if (tab === 'appels') return <>
      {fw && <button className="pbq warn pf-al" onClick={() => pick('renvois')}><TriangleAlert size={14} /><span>{fw}</span><ChevronRight size={13} /></button>}
      {path}<InspectorView V={V} inline /></>;
    if (tab === 'messagerie') return <Messagerie V={V} cid={c.id} />;
    if (c.ext == null) return <p className="mute lnone">Pas encore dans Wazo : publie d’abord.</p>;
    if (tab === 'poste') return !c.postes ? <Wait /> : <MesPostes c={c} ps={mine} onKey={(n) => { V.set({ utab: 'touches' }); setPos(n); }} />;
    if (bErr && !uuid) return <p className="err pf-w">{bErr}</p>;
    if (!uuid) return b ? <p className="mute lnone">Personne introuvable dans Wazo.</p> : <Wait />;
    if (tab === 'touches') return <div className="pf-keys"><Keys id={c.id} say={c.say} only={uuid} focus={pos ? { uuid, pos } : null} /></div>;
    if (tab === 'droits') return <Droits c={c} uuid={uuid} />;
    if (bErr) return <p className="err pf-w">{bErr}</p>;
    return b && p ? <Renvois c={c} b={b} p={p} onSaved={(r) => setData(bkey, r)} /> : <Wait />;
  };
  return (<>
    <div className="pf-bar">
      <div className="pf-tabs" role="tablist" aria-label="Fiche de la personne" ref={bar} onKeyDown={key}>
        {PTABS.map(([k, l, I]) => <button key={k} id={`pf-t-${k}`} role="tab" aria-selected={k === tab} aria-controls="pf-panel" tabIndex={k === tab ? 0 : -1} className={k === tab ? 'on' : ''} onClick={() => pick(k)}>
          <I size={15} />{l}{dot[k] && <i className={`pf-d ${dot[k]![0]}`} role="img" aria-label={dot[k]![1]} title={dot[k]![1]} />}</button>)}
      </div>
      <Mode k={pmode(tab)} />
    </div>
    <div key={tab} id="pf-panel" role="tabpanel" aria-labelledby={`pf-t-${tab}`} className="pf-body">{body()}</div>
  </>);
}

function MesPostes({ c, ps, onKey }: { c: PersonCtx; ps: Poste[]; onKey: (pos: number) => void }) {
  const [sel, setSel] = useState<number | null>(null);
  const p = ps.find((x) => x.lineId === sel) ?? ps[0];
  if (!p) return <div className="lbody"><LSec wide><p className="mute">Aucune ligne pour cette personne.</p></LSec></div>;
  return <>
    {ps.length > 1 && <div className="pf-pick"><span className="seg" role="group" aria-label="Poste affiché">{ps.map((x) => <button key={x.lineId} className={x === p ? 'on' : ''} aria-pressed={x === p} onClick={() => setSel(x.lineId)}>{x.model || 'Sans poste'} {x.ext}</button>)}</span></div>}
    <PosteFiche key={p.lineId} diag={c.diag} id={c.id} isGc={c.isGc} say={c.say} onDone={c.onDone} p={p} desk={ps.some((x) => x.fam === 'fixe')} onBorne={() => p.deviceId && c.onBorne(p.deviceId)} onKey={(_, n) => onKey(n)} />
  </>;
}

interface Filt { id: number; name: string; enabled: boolean; boss: { uuid: string; who: string }[]; secr: { uuid: string; who: string }[] }
function Renvois({ c, b, p, onSaved }: { c: PersonCtx; b: Board; p: Board['people'][number]; onSaved: (b: Board) => void }) {
  const [n, setN] = useState(0);
  const { data } = useApi<{ filters: Filt[] }>(`/clients/${c.id}/ops/filt`);
  const has = (l: Filt['boss']) => l.some((x) => x.uuid === p.uuid), names = (l: Filt['boss']) => l.map((x) => x.who).join(', ') || 'personne';
  const fs = (data?.filters ?? []).filter((f) => has(f.boss) || has(f.secr));
  return (
    <div className="lbody">
      <LSec><Inspector key={n} base={`/clients/${c.id}/ops/pres`} p={p} b={b} focus={null} say={c.say} fb={c.fallback(c.ext ?? p.ext)} onSaved={(r) => { onSaved(r); setN(n + 1); }} /></LSec>
      <LSec label="Filtrage d’appels">
        {!data ? <Wait /> : fs.length === 0 ? <p className="mute">Aucun filtrage.</p> : fs.map((f) => (
          <button key={f.id} className="pbq" onClick={() => c.go('filt')}><Filter size={14} /><span>{f.name}<small className="pf-s">{has(f.boss) ? `Ses appels passent par ${names(f.secr)}` : `Répond pour ${names(f.boss)}`}</small></span>{!f.enabled && <small className="mute">Coupé</small>}<ChevronRight size={13} /></button>))}
      </LSec>
    </div>
  );
}

function Messagerie({ V, cid }: { V: any; cid: string }) {
  const { own, shared } = V.sx.ubox as { own: any; shared: { id: string; name: string; ext: string; go: () => void }[] };
  const real = own && /^v\d+$/.test(own.id) ? Number(own.id.slice(1)) : null;
  return (
    <div className="pf-vm">
      <div className="pf-one"><Sw l="Boîte vocale personnelle" sub={own ? `Boîte ${own.ext}` : undefined} v={V.sx.ed.uvm} /></div>
      {own && <VmOptions o={own} />}
      {own?.mailOn && !/@/.test(own.email) && <p className="hint err">Saisis une adresse, sinon la copie ne part pas.</p>}
      {real != null && <VmMessages cid={cid} vm={real} />}
      <LSec label="Boîtes partagées consultées">
        {shared.length === 0 ? <p className="mute">Aucune.</p> : <div className="pf-l">{shared.map((v) => <button key={v.id} className="pbq" onClick={v.go}><Voicemail size={14} /><span>{v.name}</span><small className="mono">{v.ext}</small><ChevronRight size={13} /></button>)}</div>}
      </LSec>
    </div>
  );
}

interface Rights { gc: boolean; can: { k: string; l: string; st: 'ok' | 'pin' | 'no'; why: string }[]; rules: { id: number; name: string; allow: boolean; on: boolean; patterns: string[]; direct: boolean; groups: string[]; routes: string[] }[] }
function Droits({ c, uuid }: { c: PersonCtx; uuid: string }) {
  const k = `/clients/${c.id}/ops/pres/${uuid}/rights`;
  const { data: d, error } = useApi<Rights>(k);
  const [busy, setBusy] = useState(0);
  if (error) return <p className="err pf-w">{error}</p>;
  if (!d) return <Wait />;
  async function put(r: Rights['rules'][number]) {
    setBusy(r.id);
    try { setData(k, await api<Rights>(`${k}/${r.id}`, { method: 'PUT', body: { enabled: !r.direct } })); c.say(r.direct ? `${r.name} : retirée` : `${r.name} : appliquée`); }
    catch (e: any) { c.say(`Échec : ${e.message}`); }
    setBusy(0);
  }
  return (
    <div className="lbody">
      <LSec label="Peut appeler">
        <dl className="pf-can">{d.can.map((x) => <div key={x.k}><dt>{x.l}</dt><dd className={x.st}>{x.st === 'ok' ? 'Oui' : x.st === 'pin' ? 'Avec un code' : 'Non'}{x.why && <small>{x.why}</small>}</dd></div>)}</dl>
      </LSec>
      <LSec label="Règles appliquées à la personne" right={<button className="btn sm2 ghost" onClick={() => c.go('perm')}>Droits d’appel<ChevronRight size={14} /></button>}>
        {d.rules.length === 0 ? <p className="mute">Aucune règle chez ce client.</p> : <div className="pf-l">{d.rules.map((r) => {
          const via = [...r.groups, ...r.routes].map((n) => `« ${n} »`), lock = r.allow && !d.gc;
          return <div key={r.id} className={`pf-r ${r.on ? '' : 'off'}`}>
            <span><b>{r.name}</b><small>{r.allow ? 'Autorise' : 'Bloque'} <span className="mono">{r.patterns.slice(0, 3).join(', ')}{r.patterns.length > 3 ? '…' : ''}</span></small>
              {via.length > 0 && <small>Déjà appliquée par {via.join(', ')}</small>}{!r.on && <small className="t-warn">Règle coupée</small>}</span>
            <button className={`swo ${r.direct ? 'on' : ''}`} role="switch" aria-checked={r.direct} aria-label={r.name} disabled={!!busy || lock} title={lock ? 'Réservé aux équipes GC' : undefined} onClick={() => put(r)}><i /></button>
          </div>; })}</div>}
      </LSec>
    </div>
  );
}
