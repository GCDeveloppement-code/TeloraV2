'use client';
import { Pop } from '@/components/Pop';
// Présence et renvois d'un client : une ligne par personne, avec Ne pas déranger et ses
// trois renvois. Chaque case se règle sur place (collègue, groupe, messagerie ou numéro
// vérifié) et part aussitôt dans Wazo. `Inspector` : les mêmes réglages dans la fiche.
import './presence.css';
import { Help } from '@/components/Help';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Ban, Check, Hash, History, Link2, Loader2, PhoneForwarded, Plus, RefreshCw, RotateCcw, Search, Split, TriangleAlert, UserRound, Users, Voicemail, X,
} from '@/components/icons';
import { api } from '@/lib/api';
import { hueOf, iniOf } from '@/components/services/engine';
import { Mode } from '@/components/Mode';

type Kind = 'unconditional' | 'busy' | 'noanswer';
type Col = 'ok' | 'dnd' | 'fwd' | 'cond';
type Dest = { type: 'user' | 'group' | 'vm' | 'ext'; label: string; uuid?: string; id?: number; number?: string };
type Fw = { enabled: boolean; raw: string; dest: Dest | null; warn: string | null };
type Person = { uuid: string; who: string; ext: string; st: string; dnd: boolean; col: Col; fwd: Record<Kind, Fw>; hasVm: boolean; warn: string | null };
export type Board = { people: Person[]; colleagues: { uuid: string; who: string; ext: string; st: string }[]; groups: { id: number; name: string; ext: string }[]; recent: { n: string }[];
  rules: string[]; vm: boolean; gc: boolean; out: { ok: boolean; msg: string | null; canLink: boolean } };
type Sel = { type: 'user'; user: string; label: string } | { type: 'group'; group: number; label: string } | { type: 'vm'; label: string } | { type: 'ext'; number: string; label: string };
type Row = { on: boolean; sel: Sel | null; confirm: boolean };
type Draft = { dnd: boolean; f: Record<Kind, Row> };
type Check = { status: 'ok' | 'confirm' | 'refused'; msg: string; display: string; warn: string | null; dial: string | null };

const KINDS: Kind[] = ['unconditional', 'busy', 'noanswer'];
const KL: Record<Kind, { l: string }> = { unconditional: { l: 'Renvoi immédiat' }, busy: { l: 'Si occupé' }, noanswer: { l: 'Si pas de réponse' } };
const COLS: { k: Col; l: string; tc: string; I: typeof Ban }[] = [
  { k: 'ok', l: 'Disponible', tc: 't-user', I: UserRound },
  { k: 'dnd', l: 'Ne pas déranger', tc: 't-sec', I: Ban },
  { k: 'fwd', l: 'Renvoyé', tc: 't-route', I: PhoneForwarded },
  { k: 'cond', l: 'Renvoi conditionnel', tc: 't-ext', I: Split },
];

function Av({ who }: { who: string }) { return <span className={`av ${hueOf(who)}`}>{iniOf(who)}</span>; }
function selOf(f: Fw): Sel | null {
  const d = f.dest; if (!d) return null;
  if (d.type === 'user' && d.uuid) return { type: 'user', user: d.uuid, label: d.label };
  if (d.type === 'group' && d.id) return { type: 'group', group: d.id, label: d.label };
  if (d.type === 'vm') return { type: 'vm', label: d.label };
  return { type: 'ext', number: f.raw, label: d.label };
}
const toIn = (s: Sel) => { const { label, ...r } = s; return r; };
const draftOf = (p: Person): Draft => ({ dnd: p.dnd, f: Object.fromEntries(KINDS.map((k) => [k, { on: p.fwd[k].enabled, sel: selOf(p.fwd[k]), confirm: false }])) as Record<Kind, Row> });
const DI = { user: UserRound, group: Users, vm: Voicemail, ext: Hash };

// Vérification en direct d'un numéro saisi : format, anti-fraude, sortie opérateur.
function useCheck(base: string, uuid: string, number: string) {
  const [res, setRes] = useState<Check | null>(null); const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!number.trim()) { setRes(null); return; }
    setLoading(true); let live = true;
    const t = setTimeout(() => api<Check>(`${base}/${uuid}/check`, { method: 'POST', body: { destination: { type: 'ext', number } } })
      .then((r) => live && setRes(r)).catch((e) => live && setRes({ status: 'refused', msg: e.message, display: '', warn: null, dial: null })).finally(() => live && setLoading(false)), 280);
    return () => { live = false; clearTimeout(t); };
  }, [base, uuid, number]);
  return { res, loading };
}

type Fallback = (ext: string) => { l: string; go: () => void } | null;
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Même règle que le serveur, pour que la ligne change dès le clic.
const colOf = (p: Person): Col => (p.dnd ? 'dnd' : p.fwd.unconditional.enabled ? 'fwd' : p.fwd.busy.enabled || p.fwd.noanswer.enabled ? 'cond' : 'ok');

export function Presence({ id, say, fallback }: { id: string; say: (t: string) => void; fallback?: Fallback }) {
  const base = `/clients/${id}/ops/pres`;
  const [b, setB] = useState<Board | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string[]>([]);
  const [linking, setLinking] = useState(false);
  const [open, setOpen] = useState<{ uuid: string; k: Kind } | null>(null);
  const [col, setCol] = useState<Col | null>(null);
  const [q, setQ] = useState('');
  const work = useRef(new Set<string>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const load = useCallback(() => api<Board>(`${base}/board`).then((r) => { setB(r); setErr(''); }).catch((e) => setErr(e.message)), [base]);
  useEffect(() => { load(); }, [load]);
  const closePick = useCallback(() => setOpen(null), []);

  // La ligne change tout de suite, puis Wazo confirme. Les envois passent l'un après l'autre :
  // une réponse ne remet jamais une autre ligne, encore en attente, à son état d'avant.
  function act(p: Person, ok: string, send: () => Promise<Board>, change: (x: Person) => Person) {
    if (work.current.has(p.uuid)) return;
    const mark = () => setBusy([...work.current]);
    const next = (x: Person) => { const n = change(x); return { ...n, col: colOf(n) }; };
    work.current.add(p.uuid); mark(); setOpen(null);
    setB((c) => c && { ...c, people: c.people.map((x) => (x.uuid === p.uuid ? next(x) : x)) });
    queue.current = queue.current.then(async () => {
      try {
        const r = await send();
        work.current.delete(p.uuid);
        setB((c) => ({ ...r, people: r.people.map((x) => (work.current.has(x.uuid) && c?.people.find((y) => y.uuid === x.uuid)) || x) }));
        say(ok);
      } catch (e: any) {
        work.current.delete(p.uuid);
        setB((c) => c && { ...c, people: c.people.map((x) => (x.uuid === p.uuid ? p : x)) });
        say(`Échec : ${e.message}`);
      }
      mark();
    });
  }
  const put = (p: Person, path: string, body: unknown) => () => api<Board>(`${base}/${p.uuid}/${path}`, { method: 'PUT', body });
  const dnd = (p: Person, on: boolean) => act(p, on ? `${p.who} : Ne pas déranger` : `${p.who} : Ne pas déranger retiré`,
    () => api(`${base}/${p.uuid}/dnd`, { method: 'PUT', body: { enabled: on } }).then(() => api<Board>(`${base}/board`)), (x) => ({ ...x, dnd: on }));
  const free = (p: Person) => act(p, `${p.who} est disponible`, put(p, 'state', { state: 'ok' }),
    (x) => ({ ...x, dnd: false, warn: null, fwd: Object.fromEntries(KINDS.map((k) => [k, { ...x.fwd[k], enabled: false }])) as Person['fwd'] }));
  const forward = (p: Person, k: Kind, on: boolean, s: Sel | null, confirm = false) => act(p, on ? `${KL[k].l} : ${p.who} vers ${s?.label ?? p.fwd[k].dest?.label}` : `${KL[k].l} coupé pour ${p.who}`,
    put(p, `forwards/${k}`, { enabled: on, ...(s ? { destination: toIn(s) } : {}), ...(confirm ? { confirm } : {}) }),
    (x) => ({ ...x, fwd: { ...x.fwd, [k]: { ...x.fwd[k], enabled: on, warn: null, ...(s ? { dest: { type: s.type, label: s.label } } : {}) } } }));

  if (err) return <><Bar onReload={load} /><p className="err">{err}</p></>;
  if (!b) return <><Bar onReload={load} /><p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture des présences dans Wazo…</p></>;
  const n = (c: Col) => b.people.filter((p) => p.col === c).length;
  const list = b.people.filter((p) => (!col || p.col === col) && (!q || norm(p.who).includes(norm(q)) || p.ext.includes(q.trim())));

  return (
    <div className="pz">
      <Bar onReload={load} rules={b.rules}>
        <div className="seg pz-f" role="group" aria-label="Filtrer par état">
          <button className={col ? '' : 'on'} aria-pressed={!col} onClick={() => setCol(null)}>Tous <span className="num">{b.people.length}</span></button>
          {COLS.map((c) => <button key={c.k} className={`${c.tc} ${col === c.k ? 'on' : ''} ${n(c.k) ? '' : 'nul'}`} aria-pressed={col === c.k} onClick={() => setCol(col === c.k ? null : c.k)}><c.I size={14} />{c.l} <span className="num">{n(c.k)}</span></button>)}
        </div>
        {b.people.length > 12 && <label className="srch"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom ou poste" aria-label="Rechercher une personne" /></label>}
      </Bar>
      {b.out.msg && (
        <div className="pz-out" role="status"><TriangleAlert size={16} /><b>{b.out.msg}</b>
          {b.out.canLink && <button className="btn sm2" disabled={linking} onClick={async () => { setLinking(true); try { await api(`/clients/${id}/raccordement/reparer`, { method: 'POST', body: {} }); await load(); say('Raccordement réparé'); } catch (e: any) { say(`Échec : ${e.message}`); } setLinking(false); }}>
            {linking ? <Loader2 size={14} className="spin" /> : <Link2 size={14} />}Réparer</button>}
        </div>)}
      <div className="pz-tab" role="table" aria-label="Présence et renvois, par personne">
        <div className="pz-l pz-hd" role="row">
          <span role="columnheader">Personne</span><span role="columnheader">Ne pas déranger</span>
          {KINDS.map((k) => <span role="columnheader" key={k}>{KL[k].l}</span>)}<span role="columnheader"><span className="pz-sr">Tout couper</span></span>
        </div>
        {list.length === 0 && <div role="row"><p role="cell" className="mute pz-none">Personne</p></div>}
        {list.map((p) => {
          const wait = busy.includes(p.uuid), fb = fallback?.(p.ext) ?? null;
          return (
            <div key={p.uuid} data-uuid={p.uuid} data-col={p.col} className="pz-l pz-p" role="row" aria-busy={wait}>
              <div role="rowheader" className="pz-who"><Av who={p.who} /><span className="pz-t"><b title={p.who}>{p.who}</b><small>{p.ext && <span className="mono">{p.ext}</span>}{p.st !== 'none' && <span className={`dot ${p.st}`} />}</small></span></div>
              <div role="cell" className="pz-c pz-cd"><span className="pz-cl" aria-hidden="true">Ne pas déranger</span><Switch on={p.dnd} onChange={(v) => dnd(p, v)} label={`Ne pas déranger, ${p.who}`} /></div>
              {KINDS.map((k) => {
                const f = p.fwd[k], on = f.enabled, picking = open?.uuid === p.uuid && open.k === k;
                // Un renvoi immédiat prend tous les appels : les deux autres ne servent plus tant qu'il est là.
                const idle = on && k !== 'unconditional' && p.fwd.unconditional.enabled;
                const plan = !on && k === 'noanswer' && !p.fwd.unconditional.enabled ? fb : null;
                const I = on && f.dest ? DI[f.dest.type] : Plus;
                return (
                  <div role="cell" className="pz-c" key={k}><span className="pz-cl" aria-hidden="true">{KL[k].l}</span>
                    <button className={`pz-v ${on ? 'on' : ''} ${idle ? 'idle' : ''}`} aria-expanded={picking} aria-haspopup="dialog" title={idle ? 'En pause : le renvoi immédiat passe avant' : on ? f.dest?.label : plan ? `Suite du plan d’appel : ${plan.l}` : undefined}
                      aria-label={`${KL[k].l}, ${p.who} : ${on ? f.dest?.label ?? '?' : 'aucun'}${plan ? `, suite du plan d’appel : ${plan.l}` : ''}`} onClick={() => !wait && setOpen(picking ? null : { uuid: p.uuid, k })}>
                      <I size={14} /><span>{on ? f.dest?.label ?? '?' : plan ? <>Plan d’appel : {plan.l.replace(/ \(.*/, '')}</> : 'Aucun'}</span></button>
                    {on && f.warn && <small className="pz-w"><TriangleAlert size={12} /><span>{f.warn}</span></small>}
                    {picking && <Picker base={base} p={p} b={b} cur={selOf(f)} onClose={closePick} onChoose={(s, confirm) => forward(p, k, true, s, confirm)}
                      head={<div className="pz-ph"><b>{KL[k].l}<small>{p.who}</small></b>
                        {on ? <button className="btn sm2 dan" onClick={() => forward(p, k, false, null)}><X size={14} />Couper</button>
                          // Un numéro extérieur repasse par l'onglet Numéro, qui le revérifie.
                          : f.dest && f.dest.type !== 'ext' && <button className="btn sm2" onClick={() => forward(p, k, true, null)}><RotateCcw size={14} />Remettre {f.dest.label}</button>}</div>}
                      foot={k === 'noanswer' && fb ? <button className="lnk pz-pf" onClick={fb.go}>Sans renvoi, le plan d’appel suit : {fb.l}<Mode k="d" /></button> : null} />}
                  </div>);
              })}
              <div role="cell" className="pz-x">{wait ? <Loader2 size={15} className="spin" /> : p.col !== 'ok' && <button className="btn ghost sm2" onClick={() => free(p)} aria-label={`Tout couper pour ${p.who}`} title="Couper les renvois et Ne pas déranger"><X size={14} />Tout couper</button>}</div>
            </div>);
        })}
      </div>
    </div>
  );
}

function Bar({ onReload, rules, children }: { onReload: () => void; rules?: string[]; children?: ReactNode }) {
  return <div className="opsbar pz-bar">{children}<span className="pz-br">{rules && <Help label="Règles des numéros de renvoi" lines={rules} />}<button className="btn ghost sm2" onClick={onReload} aria-label="Relire dans Wazo"><RefreshCw size={14} />Relire</button></span></div>;
}

// ===== Dans la fiche d'une personne : Ne pas déranger et les trois renvois =====
export function Inspector({ base, p, b, say, fb, onSaved }: { base: string; p: Person; b: Board; say: (t: string) => void; fb: { l: string; go: () => void } | null; onSaved: (b: Board) => void }) {
  const [d, setD] = useState<Draft>(() => draftOf(p));
  const [pick, setPick] = useState<Kind | null>(null);
  const [checks, setChecks] = useState<Partial<Record<Kind, Check | null>>>({});
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const base0 = draftOf(p);
  const dirty = JSON.stringify(d) !== JSON.stringify(base0);
  const missing = KINDS.find((k) => d.f[k].on && !d.f[k].sel);
  const blocked = KINDS.find((k) => d.f[k].on && d.f[k].sel?.type === 'ext' && (checks[k]?.status === 'refused' || (checks[k]?.status === 'confirm' && !d.f[k].confirm)));
  const set = (k: Kind, r: Partial<Row>) => setD((x) => ({ ...x, f: { ...x.f, [k]: { ...x.f[k], ...r } } }));

  async function save() {
    setSaving(true); setErr('');
    const body: any = { dnd: d.dnd };
    for (const k of KINDS) { const r = d.f[k]; body[k] = { enabled: r.on, ...(r.sel ? { destination: toIn(r.sel) } : {}), ...(r.confirm ? { confirm: true } : {}) }; }
    try { onSaved(await api<Board>(`${base}/${p.uuid}/forwards`, { method: 'PUT', body })); say(`Renvois de ${p.who} enregistrés dans Wazo`); }
    catch (e: any) { setErr(e.message); say(`Échec : ${e.message}`); }
    setSaving(false);
  }

  return (
    <aside className="pz-insp" aria-label={`Renvois de ${p.who}`}>
      <div className={`pz-row ${d.dnd ? 'on' : ''}`}>
        <Switch on={d.dnd} onChange={(v) => setD({ ...d, dnd: v })} label="Ne pas déranger" />
        <span className="pz-rt"><b>Ne pas déranger</b></span>
      </div>
      {KINDS.map((k) => (
        <FwdRow key={k} k={k} base={base} p={p} b={b} row={d.f[k]} stored={p.fwd[k]} picking={pick === k}
          onToggle={(v) => { set(k, { on: v }); if (v && !d.f[k].sel) setPick(k); }} onPick={() => setPick(pick === k ? null : k)}
          onChoose={(s, confirm) => { set(k, { sel: s, on: true, confirm }); setPick(null); }} onConfirm={(v) => set(k, { confirm: v })} onClosePick={() => setPick(null)}
          onCheck={(c) => setChecks((x) => (x[k] === c ? x : { ...x, [k]: c }))} />))}
      {fb && (
        <div className="pz-row pz-fb">
          <span className="pz-rt"><b>Sinon, sans réponse en 20 s<Mode k="d" /></b>
            <button className="pz-dest" onClick={fb.go} aria-label={`Suite du plan d’appel : ${fb.l}. Modifier dans la fiche`}><PhoneForwarded size={14} /><span>{fb.l}</span></button></span>
        </div>)}
      {err && <p className="hint err" role="alert">{err}</p>}
      <footer className="pz-if">
        <button className="btn pri sm2" disabled={!dirty || !!missing || !!blocked || saving} onClick={save}>{saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />}Enregistrer</button>
      </footer>
    </aside>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`pz-sw ${on ? 'on' : ''}`} onClick={() => onChange(!on)}><i /></button>;
}

function FwdRow({ k, base, p, b, row, stored, picking, onToggle, onPick, onChoose, onConfirm, onClosePick, onCheck }: {
  k: Kind; base: string; p: Person; b: Board; row: Row; stored: Fw; picking: boolean; onToggle: (v: boolean) => void; onPick: () => void;
  onChoose: (s: Sel, confirm: boolean) => void; onConfirm: (v: boolean) => void; onClosePick: () => void; onCheck: (c: Check | null) => void;
}) {
  const ext = row.sel?.type === 'ext' ? row.sel.number : '';
  const { res } = useCheck(base, p.uuid, ext);
  useEffect(() => { onCheck(ext ? res : null); }, [ext, res]); // eslint-disable-line react-hooks/exhaustive-deps
  const same = JSON.stringify(row.sel) === JSON.stringify(selOf(stored));
  const warns = [...new Set([row.on && res && res.status !== 'refused' ? res.warn : null, row.on && same ? stored.warn : null].filter(Boolean) as string[])];
  const I = row.sel ? DI[row.sel.type] : PhoneForwarded;
  return (
    <div className={`pz-row ${row.on ? 'on' : ''}`}>
      <Switch on={row.on} onChange={onToggle} label={KL[k].l} />
      <span className="pz-rt"><b>{KL[k].l}</b>
        <button className={`pz-dest ${row.sel ? '' : 'empty'}`} onClick={onPick} aria-expanded={picking} aria-label={`Destination du ${KL[k].l.toLowerCase()} : ${row.sel?.label ?? 'à choisir'}`}>
          <I size={14} /><span>{row.sel ? row.sel.label : 'Choisir une destination'}</span></button>
        {row.on && res?.status === 'refused' && <small className="pz-bad" role="alert"><Ban size={12} />{res.msg}</small>}
        {row.on && res?.status === 'confirm' && <label className="pz-conf"><input type="checkbox" checked={row.confirm} onChange={(e) => onConfirm(e.target.checked)} /><span>{res.msg} <b>Je valide</b></span></label>}
        {warns.map((w) => <small className="pz-w one" key={w} title={w} role="status"><TriangleAlert size={12} /><span>{w}</span></small>)}
      </span>
      {picking && <Picker base={base} p={p} b={b} cur={row.sel} onChoose={onChoose} onClose={onClosePick} />}
    </div>
  );
}

function Picker({ base, p, b, cur, head, foot, onChoose, onClose }: { base: string; p: Person; b: Board; cur: Sel | null; head?: ReactNode; foot?: ReactNode; onChoose: (s: Sel, confirm: boolean) => void; onClose: () => void }) {
  const [tab, setTab] = useState<Sel['type']>(cur?.type ?? 'user');
  const [q, setQ] = useState('');
  const [num, setNum] = useState(cur?.type === 'ext' ? cur.number : '');
  const [ok, setOk] = useState(false);
  const { res, loading } = useCheck(base, p.uuid, tab === 'ext' ? num : '');
  useEffect(() => setOk(false), [num]);
  const people = b.colleagues.filter((c) => c.uuid !== p.uuid && (norm(c.who).includes(norm(q)) || c.ext.includes(q)));
  const can = res && !loading && (res.status === 'ok' || (res.status === 'confirm' && ok));
  const tabs = [['user', 'Collègue', UserRound], ['group', 'Groupe', Users], ['vm', 'Messagerie', Voicemail], ['ext', 'Numéro', Hash]] as const;
  return (
    <Pop onClose={onClose}><div className="pz-pick" role="dialog" aria-label="Choisir la destination" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation();  onClose(); } }}>
      {head}
      <div className="seg" role="tablist">{tabs.map(([t, l, I]) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}><I size={13} />{l}</button>)}</div>
      {tab === 'user' && (<>
        <label className="pz-q"><Search size={14} /><input className="in" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom ou poste" aria-label="Rechercher un collègue" /></label>
        <div className="pz-list">{people.length === 0 ? <span className="mute">Aucun collègue ne correspond.</span> : people.map((c) => (
          <button key={c.uuid} aria-pressed={cur?.type === 'user' && cur.user === c.uuid} onClick={() => onChoose({ type: 'user', user: c.uuid, label: c.who }, false)}><Av who={c.who} /><span><b>{c.who}</b><small className="mono">{c.ext}</small></span>{c.st !== 'none' && <span className={`dot ${c.st}`} />}</button>))}</div>
      </>)}
      {tab === 'group' && <div className="pz-list">{b.groups.length === 0 ? <span className="mute">Aucun groupe avec un numéro chez ce client.</span> : b.groups.map((g) => (
        <button key={g.id} aria-pressed={cur?.type === 'group' && cur.group === g.id} onClick={() => onChoose({ type: 'group', group: g.id, label: g.name }, false)}><span className="ni t-route"><Users size={14} /></span><span><b>{g.name}</b><small className="mono">{g.ext}</small></span></button>))}</div>}
      {tab === 'vm' && (p.hasVm
        ? <button className="btn sm2" autoFocus onClick={() => onChoose({ type: 'vm', label: 'Messagerie' }, false)}><Voicemail size={14} />Messagerie de {p.who}</button>
        : <p className="mute pz-small">{b.vm ? 'Pas de messagerie' : 'Dépôt sur messagerie inactif dans Wazo'}</p>)}
      {tab === 'ext' && (<>
        <span className="pz-numl"><input className="in" autoFocus inputMode="tel" autoComplete="off" maxLength={32} value={num} onChange={(e) => setNum(e.target.value)} placeholder="06 12 34 56 78 ou +44 20…" aria-label="Numéro de renvoi"
          onKeyDown={(e) => { if (e.key === 'Enter' && can) onChoose({ type: 'ext', number: num, label: res!.display }, res!.status === 'confirm'); }} /><Help label="Règles des numéros de renvoi" lines={b.rules} /></span>
        {b.recent.length > 0 && <div className="pz-rec"><History size={13} aria-label="Récents" />{b.recent.map((r) => <button key={r.n} className="chip mono" onClick={() => setNum(r.n)}>{r.n}</button>)}</div>}
        {loading && <small className="mute pz-small"><Loader2 size={12} className="spin" /> Vérification…</small>}
        {!loading && res && (<div className={`pz-chk ${res.status}`} role="status">
          {res.status === 'refused' ? <Ban size={14} /> : res.status === 'confirm' ? <TriangleAlert size={14} /> : <Check size={14} />}
          <span><b>{res.status === 'refused' ? 'Refusé' : res.display}</b><small>{res.msg}{res.dial && res.status !== 'refused' ? <> · <span className="mono">{res.dial}</span></> : null}</small></span></div>)}
        {!loading && res?.status === 'confirm' && <label className="pz-conf"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /><span>Je valide ce numéro</span></label>}
        {!loading && res?.warn && res.status !== 'refused' && <small className="pz-w one" title={res.warn}><TriangleAlert size={12} /><span>{res.warn}</span></small>}
        <button className="btn pri sm2" disabled={!can} onClick={() => onChoose({ type: 'ext', number: num, label: res!.display }, res!.status === 'confirm')}><Check size={14} />Utiliser ce numéro</button>
      </>)}
      {foot}
    </div></Pop>
  );
}
