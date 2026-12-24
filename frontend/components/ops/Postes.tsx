'use client';
// Les postes d'un client. Deux familles, deux fiches : un téléphone fixe a un écran et des touches,
// un sans fil est un combiné rattaché à sa borne. La borne est l'équipement que l'on provisionne.
import { ask } from '@/components/Ask';
import { useEffect, useState } from 'react';
import { BookUser, Loader2, Phone, PhoneOff, Radio, RefreshCw, RotateCcw, Smartphone } from '@/components/icons';
import { LGroup, LHead, LP, LRow, LSec } from '@/components/lp/ListPanel';
import { api } from '@/lib/api';
import { useApi } from '@/lib/cache';
import { BorneSchema, type BorneView } from './Borne';
import { RingTest } from './CallTest';
import { SyncChip, SyncMark, SyncTrail, type Sync } from './ConfigState';
import type { View } from './Keys';
import { DeviceClock } from './PostesClock';
import { DeviceSettings } from './PostesSettings';
import { DeviceAccess, DeviceLifecycle } from './PostesTools';
import { RpsState } from './RpsState';
import { DeskPhone, Handset } from './Tel';

export interface Poste { lineId: number; deviceId: string | null; fam: 'fixe' | 'sansfil' | null; ext: string; who: string; userUuid: string | null; model: string; mac: string; ip: string | null; version?: string | null; st: 'ok' | 'off' | 'fail' | 'none'; detail: string; borne?: { pos: number | null; used: number; max: number }; sync?: Sync }

interface Props { id: string; postes: Poste[]; sel: Poste | null; onSel: (p: Poste | null) => void; prep: React.ReactNode; isGc: boolean; say: (t: string) => void; onDone: () => void; onKey: (uuid: string, pos: number) => void; borne?: string | null; diag?: (ext: string, extra?: React.ReactNode) => React.ReactNode }
type Item = { k: string; ps: Poste[]; borne: boolean };

const down = (p: Poste) => p.st === 'off' || p.st === 'fail';
const s = (n: number) => (n > 1 ? 's' : '');
const byExt = (a: Poste, b: Poste) => (a.borne?.pos ?? 0) - (b.borne?.pos ?? 0) || a.ext.localeCompare(b.ext, 'fr', { numeric: true });

export function Postes({ id, postes, sel, onSel, prep, isGc, say, onDone, onKey, borne, diag }: Props) {
  // Borne ouverte (borne : celle demandée depuis la fiche d'une personne) ; sinon c'est la ligne choisie (sel).
  const [bsel, setBsel] = useState<string | null>(borne ?? null);
  useEffect(() => { if (sel) setBsel(null); }, [sel]);

  // Une borne et ses combinés restent ensemble, tout le reste est une ligne par poste.
  const bornes = new Map<string, Poste[]>();
  for (const p of postes) if (p.borne && p.deviceId) bornes.set(p.deviceId, [...(bornes.get(p.deviceId) ?? []), p]);
  const items: Item[] = [...postes.filter((p) => !p.borne).map((p) => ({ k: `l${p.lineId}`, ps: [p], borne: false })), ...[...bornes].map(([k, ps]) => ({ k, ps: ps.sort(byExt), borne: true }))];
  const bad = items.filter((x) => x.ps.some(down)), fine = items.filter((x) => !bad.includes(x));
  const groups: [string, Item[]][] = [
    ['À régler', bad],
    ['Téléphones fixes', fine.filter((x) => !x.borne && x.ps[0].deviceId && x.ps[0].fam !== 'sansfil')],
    ['Sans fil', fine.filter((x) => x.borne || (x.ps[0].deviceId && x.ps[0].fam === 'sansfil'))],
    ['Sans poste', fine.filter((x) => !x.borne && !x.ps[0].deviceId)],
  ];
  const first = groups.find(([, l]) => l.length)?.[1][0];
  const bid = bsel && bornes.has(bsel) ? bsel : !sel && first?.borne ? first.k : null;
  const cur = bid ? null : sel ?? first?.ps[0] ?? null;

  let i = 0;
  const line = (p: Poste, nest = false) => <LRow key={p.lineId} i={i++} nest={nest} on={!prep && cur?.lineId === p.lineId} onClick={() => onSel(p)}
    icon={nest || p.fam === 'sansfil' ? <Smartphone size={nest ? 15 : 17} /> : p.deviceId ? <Phone size={17} /> : <PhoneOff size={17} />} title={p.who} mono={p.ext}
    sub={down(p) || !p.deviceId ? p.detail : nest ? (p.borne?.pos ? `Compte ${p.borne.pos}` : p.detail) : p.model} subTone={p.st === 'off' ? 'bad' : p.st === 'fail' ? 'warn' : undefined}
    dot={p.st === 'none' ? '' : p.st} right={nest ? undefined : <SyncMark s={p.sync} />} />;
  const row = (x: Item) => {
    if (!x.borne) return line(x.ps[0]);
    const p = x.ps[0], ko = x.ps.filter(down).length;
    return <div key={x.k} role="group" aria-label={`Borne ${p.model}`} style={{ display: 'contents' }}>
      <LRow i={i++} on={!prep && bid === x.k} onClick={() => { onSel(null); setBsel(x.k); }} icon={<Radio size={17} />} title={p.model} subTone={ko ? 'bad' : undefined}
        sub={ko ? `${ko} combiné${s(ko)} sur ${x.ps.length} non enregistré${s(ko)}` : `${x.ps.length} combiné${s(x.ps.length)}`} mono={`${p.borne!.used} / ${p.borne!.max}`} right={<SyncMark s={p.sync} />} />
      {x.ps.map((q) => line(q, true))}
    </div>;
  };

  const tools = { id, isGc, say, onDone, diag };
  return <LP panelKey={prep ? 'prep' : bid ?? cur?.lineId}
    list={groups.map(([l, xs]) => xs.length > 0 && <div key={l} style={{ display: 'contents' }}><LGroup label={l} n={xs.flatMap((x) => x.ps).filter((p) => l !== 'À régler' || down(p)).length} />{xs.map(row)}</div>)}
    panel={prep || (bid ? <BornePanel {...tools} ps={bornes.get(bid)!} /> : !cur ? null : !cur.deviceId ? <NoPhone id={id} p={cur} diag={diag} />
      : cur.fam === 'sansfil' ? <HandsetPanel {...tools} p={cur} desk={postes.some((q) => q.userUuid && q.userUuid === cur.userUuid && q.fam === 'fixe')} onBorne={() => { onSel(null); setBsel(cur.deviceId); }} />
        : <DeskPanel {...tools} p={cur} onKey={onKey} />)} />;
}

type Tools = { id: string; isGc: boolean; say: (t: string) => void; onDone: () => void; diag?: Props['diag'] };
const State = ({ p, sync }: { p: Poste; sync?: boolean }) => <span className="cfst"><span className="st"><span className={`dot ${p.st}`} />{p.detail}</span>{sync && <SyncChip s={p.sync} />}</span>;

// « Pourquoi ça ne sonne pas ? » (si l'utilisateur est publié) et « Faire sonner ».
function DiagSec({ id, p, diag }: { id: string; p: Poste; diag?: Props['diag'] }) {
  const ring = p.userUuid ? <RingTest key={p.lineId} id={id} p={p} /> : null, node = diag?.(p.ext, ring);
  return node || ring ? <LSec wide>{node || <div className="dg-top">{ring}</div>}</LSec> : null;
}

function NoPhone({ id, p, bare, diag }: { id: string; p: Poste; bare?: boolean; diag?: Props['diag'] }) {
  return <>{!bare && <LHead big={<span className="lic big"><PhoneOff size={21} /></span>} kind={`Ligne ${p.ext}`} title={p.who} />}
    <div className="lbody"><LSec wide><p className="mute">Aucun poste physique n’est associé à cette ligne.</p></LSec><DiagSec id={id} p={p} diag={diag} /></div></>;
}

// Le même poste dans la fiche de la personne, qui porte déjà son nom : l'état seul remplace l'en-tête.
export function PosteFiche({ p, desk, onBorne, onKey, ...t }: Tools & { p: Poste; desk: boolean; onBorne: () => void; onKey: Props['onKey'] }) {
  if (!p.deviceId) return <NoPhone id={t.id} p={p} diag={t.diag} bare />;
  return p.fam === 'sansfil' ? <HandsetPanel {...t} p={p} desk={desk} onBorne={onBorne} bare /> : <DeskPanel {...t} p={p} onKey={onKey} bare />;
}
const Bare = ({ children }: { children: React.ReactNode }) => <div className="pf-st">{children}</div>;

function DeskPanel({ p, onKey, bare, ...t }: Tools & { p: Poste; onKey: Props['onKey']; bare?: boolean }) {
  return <>
    {bare ? <Bare><State p={p} sync /></Bare> : <LHead big={<span className="lic big"><Phone size={21} /></span>} kind={`Téléphone fixe ${p.ext} · ${p.model}`} title={p.who} state={<State p={p} sync />} />}
    <div className="lbody">
      <DiagSec id={t.id} p={p} diag={t.diag} />
      <LSec wide><DeskPhone id={t.id} uuid={p.userUuid} ext={p.ext} who={p.who} st={p.st} detail={p.detail} onKey={(pos) => p.userUuid && onKey(p.userUuid, pos)} /></LSec>
      <LSec wide><Facts p={p} ext /><Send {...t} p={p} name={`Poste ${p.ext}`} /></LSec>
      <Device {...t} p={p} />
    </div>
  </>;
}

function HandsetPanel({ p, desk, onBorne, bare, ...t }: Tools & { p: Poste; desk: boolean; onBorne: () => void; bare?: boolean }) {
  const { data: b } = useApi<BorneView>(p.borne && t.isGc ? `/clients/${t.id}/devices/${p.deviceId}/borne` : null);
  const hs = b?.handsets.find((h) => h.lineId === p.lineId);
  const [busy, setBusy] = useState(false);
  // Un combiné n'a pas de touches : les collègues vont dans son annuaire.
  async function addAll() {
    setBusy(true);
    try { const r = await api<View>(`/clients/${t.id}/funckeys/${p.userUuid}/blf`, { method: 'POST', body: {} }); const n = r.annuaire?.ajoutes ?? 0; t.say(n ? `${n} collègue${s(n)} ajouté${s(n)} à l’annuaire` : 'Les collègues sont déjà dans l’annuaire'); }
    catch (e: any) { t.say(`Échec : ${e.message}`); }
    setBusy(false);
  }
  return <>
    {bare ? <Bare><State p={p} sync={!p.borne} /></Bare> : <LHead big={<span className="lic big"><Smartphone size={21} /></span>} kind={`Combiné sans fil ${p.ext}${hs?.model ? ` · ${hs.model}` : p.borne ? '' : ` · ${p.model}`}`} title={p.who} state={<State p={p} sync={!p.borne} />} />}
    <div className="lbody">
      <DiagSec id={t.id} p={p} diag={t.diag} />
      <LSec wide><div className="phd"><Handset ext={p.ext} who={p.who} st={p.st} detail={p.detail} />
        <div>
          {p.borne ? <dl className="lkv"><dt>Borne</dt><dd><button type="button" className="lnk" onClick={onBorne}>{p.model}</button></dd><dt>Compte</dt><dd className="num">{p.borne.pos ?? '-'}</dd>{hs?.ipui && <><dt>IPUI</dt><dd className="mono">{hs.ipui}</dd></>}<dt>Ligne</dt><dd className="mono">SIP {p.ext}</dd></dl> : <Facts p={p} ext />}
          <div className="lacts">{p.borne ? <button className="btn" onClick={onBorne}><Radio size={16} />Ouvrir la borne</button> : null}
            {p.userUuid && !desk && <button className="btn" disabled={busy} onClick={addAll}>{busy ? <Loader2 size={16} className="spin" /> : <BookUser size={16} />}Ajouter les collègues à l’annuaire</button>}</div>
          {!p.borne && <Send {...t} p={p} name={`Poste ${p.ext}`} />}
        </div></div></LSec>
      {!p.borne && <Device {...t} p={p} />}
    </div>
  </>;
}

function BornePanel({ ps, ...t }: Tools & { ps: Poste[] }) {
  const p = ps[0], ok = ps.filter((x) => x.st === 'ok').length;
  return <>
    <LHead big={<span className="lic big"><Radio size={21} /></span>} kind="Borne sans fil" title={p.model}
      state={<span className="cfst"><span className="st"><span className={`dot ${ok === ps.length ? 'ok' : ok ? 'fail' : 'off'}`} />{ok} / {ps.length} combiné{s(ps.length)} enregistré{s(ps.length)}</span><SyncChip s={p.sync} /></span>} />
    <div className="lbody">
      {t.isGc && <LSec wide><BorneSchema id={t.id} deviceId={p.deviceId!} say={t.say} sync={p.sync} lineSt={Object.fromEntries(ps.map((x) => [x.lineId, x.st]))} onDone={t.onDone} /></LSec>}
      <LSec wide><Facts p={p} /><Send {...t} p={p} name="Borne" /></LSec>
      <Device {...t} p={p} />
    </div>
  </>;
}

// Ce que l'on fait sur l'équipement lui-même : un fixe, une borne ou un sans fil Wi-Fi.
const Facts = ({ p, ext }: { p: Poste; ext?: boolean }) => <dl className="lkv"><dt>Modèle</dt><dd>{p.model}</dd><dt>Adresse MAC</dt><dd className="mono">{p.mac}</dd><dt>Adresse IP</dt><dd className="mono">{p.ip ?? '-'}</dd><dt>Firmware</dt><dd className="mono">{p.version || '-'}</dd>{ext && <><dt>Ligne</dt><dd className="mono">SIP {p.ext}</dd></>}</dl>;

function Send({ id, p, name, say, onDone }: Tools & { p: Poste; name: string }) {
  const [busy, setBusy] = useState('');
  async function act(a: 'synchronize' | 'autoprov') {
    if (a === 'autoprov' && !await ask({ title: `Remettre ${name === 'Borne' ? 'la borne' : `le ${name.toLowerCase()}`} en autoprovision ?`, text: 'Ce téléphone perd sa ligne et ne sonne plus tant qu’on ne l’a pas attribué à nouveau.', ok: 'Remettre en autoprovision', danger: true })) return;
    setBusy(a);
    try { await api(`/clients/${id}/postes/${p.deviceId}/${a}`, { method: 'POST', body: {} }); say(a === 'synchronize' ? `${name} : configuration envoyée, en attente de relecture` : `${name} : retour en autoprovision`); }
    catch (e: any) { say(`Échec : ${e.message}`); }
    onDone(); setBusy('');
  }
  return <>
    <div className="lacts" style={{ marginTop: 14 }}>
      <button className="btn pri" disabled={!!busy} onClick={() => act('synchronize')}>{busy === 'synchronize' ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}Resynchroniser</button>
      <button className="btn" disabled={!!busy} onClick={() => act('autoprov')}>{busy === 'autoprov' ? <Loader2 size={16} className="spin" /> : <RotateCcw size={16} />}Remettre en autoprovision</button>
    </div>
    <SyncTrail s={p.sync} />
  </>;
}

function Device({ id, isGc, say, onDone, p }: Tools & { p: Poste }) {
  const d = { id, deviceId: p.deviceId!, say };
  return <>
    <LSec><DeviceClock id={id} deviceId={p.deviceId!} /></LSec>
    {isGc && <>
      <LSec><DeviceSettings {...d} onDone={onDone} /></LSec>
      <LSec><DeviceAccess {...d} /></LSec>
      <LSec><RpsState {...d} /></LSec>
      <LSec wide><DeviceLifecycle {...d} mac={p.mac} ext={p.ext} borne={p.borne} onDone={onDone} /></LSec>
    </>}
  </>;
}
