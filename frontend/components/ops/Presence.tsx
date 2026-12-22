'use client';
import { Pop } from '@/components/Pop';
// Présence et renvois d'un client : on glisse une personne d'une colonne à
// l'autre (souris, doigt via la poignée, ou clavier) et l'état change dans Wazo.
// Un clic ouvre l'inspecteur à droite : Ne pas déranger et les trois renvois,
// chacun avec sa destination (collègue, groupe, messagerie ou numéro vérifié).
import './presence.css';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Ban, Check, GripVertical, Hash, History, Link2, Loader2, PhoneForwarded, RefreshCw, Search, Split, TriangleAlert, UserRound, Users, Voicemail, X,
} from '@/components/icons';
import { api } from '@/lib/api';
import { zoomOf } from '@/lib/display';
import { hueOf, iniOf } from '@/components/services/engine';
import { Mode } from '@/components/Mode';

type Kind = 'unconditional' | 'busy' | 'noanswer';
type Col = 'ok' | 'dnd' | 'fwd' | 'cond';
type Dest = { type: 'user' | 'group' | 'vm' | 'ext'; label: string; uuid?: string; id?: number; number?: string };
type Fw = { enabled: boolean; raw: string; dest: Dest | null; warn: string | null };
type Person = { uuid: string; who: string; ext: string; st: string; dnd: boolean; col: Col; fwd: Record<Kind, Fw>; hasVm: boolean; warn: string | null };
type Board = { people: Person[]; colleagues: { uuid: string; who: string; ext: string; st: string }[]; groups: { id: number; name: string; ext: string }[]; recent: { n: string }[];
  rules: string[]; vm: boolean; gc: boolean; out: { ok: boolean; msg: string | null; canLink: boolean } };
type Sel = { type: 'user'; user: string; label: string } | { type: 'group'; group: number; label: string } | { type: 'vm'; label: string } | { type: 'ext'; number: string; label: string };
type Row = { on: boolean; sel: Sel | null; confirm: boolean };
type Draft = { dnd: boolean; f: Record<Kind, Row> };
type Check = { status: 'ok' | 'confirm' | 'refused'; msg: string; display: string; warn: string | null; dial: string | null };

const KINDS: Kind[] = ['unconditional', 'busy', 'noanswer'];
const KL: Record<Kind, { l: string }> = { unconditional: { l: 'Renvoi immédiat' }, busy: { l: 'Si occupé' }, noanswer: { l: 'Si pas de réponse' } };
const COLS: { k: Col; l: string; drop: string; tc: string; I: typeof Ban }[] = [
  { k: 'ok', l: 'Disponible', drop: 'Tout retirer', tc: 't-user', I: UserRound },
  { k: 'dnd', l: 'Ne pas déranger', drop: 'Activer', tc: 't-sec', I: Ban },
  { k: 'fwd', l: 'Renvoyé', drop: 'Choisir la destination', tc: 't-route', I: PhoneForwarded },
  { k: 'cond', l: 'Renvoi conditionnel', drop: 'Choisir quand et où', tc: 't-ext', I: Split },
];
const colL = (k: Col) => COLS.find((c) => c.k === k)!.l;

function Av({ who }: { who: string }) { return <span className={`av ${hueOf(who)}`}>{iniOf(who)}</span>; }
// Explication seulement à la demande : petite icône « ? » avec infobulle.
function Help({ label, lines }: { label: string; lines: string[] }) {
  const id = useId();
  return <span className="pz-help"><button type="button" aria-label={label} aria-describedby={id}>?</button><span role="tooltip" id={id}>{lines.map((l, i) => <span key={i}>{l}</span>)}</span></span>;
}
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
function short(p: Person) {
  if (p.col === 'fwd') return `vers ${p.fwd.unconditional.dest?.label ?? '?'}`;
  if (p.col === 'cond') return [p.fwd.busy.enabled && `occupé : ${p.fwd.busy.dest?.label}`, p.fwd.noanswer.enabled && `sans réponse : ${p.fwd.noanswer.dest?.label}`].filter(Boolean).join(' · ');
  return '';
}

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
export function Presence({ id, say, focusExt, fallback }: { id: string; say: (t: string) => void; focusExt?: string | null; fallback?: Fallback }) {
  const base = `/clients/${id}/ops/pres`;
  const [b, setB] = useState<Board | null>(null);
  const [err, setErr] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [insp, setInsp] = useState<{ uuid: string; focus: Kind | 'cond' | null; n: number } | null>(null);
  const [dragging, setDragging] = useState<Person | null>(null);
  const [over, setOver] = useState<Col | null>(null);
  const [kb, setKb] = useState<{ uuid: string; col: Col } | null>(null);
  const [live, setLive] = useState('');
  const [landed, setLanded] = useState<string | null>(null);
  const drag = useRef<{ p: Person; z: number; sx: number; sy: number; ox: number; oy: number; w: number; x: number; y: number; on: boolean } | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const overRef = useRef<Col | null>(null);
  const swallow = useRef(false);

  const load = useCallback(() => api<Board>(`${base}/board`).then((r) => { setB(r); setErr(''); }).catch((e) => setErr(e.message)), [base]);
  useEffect(() => { load(); }, [load]);
  // Arrivée depuis la fiche d'un utilisateur : son panneau s'ouvre tout de suite.
  const focused = useRef(false);
  useEffect(() => {
    if (!b || !focusExt || focused.current) return;
    focused.current = true;
    const p = b.people.find((x) => String(x.ext) === String(focusExt));
    if (p) setInsp({ uuid: p.uuid, focus: null, n: Date.now() });
  }, [b, focusExt]);
  // Après un dépôt au clavier, la carte change de colonne : on lui rend le focus.
  useEffect(() => {
    if (!landed || (document.activeElement && document.activeElement !== document.body)) return;
    document.querySelector<HTMLButtonElement>(`.pz-card[data-uuid="${landed}"]`)?.focus();
  }, [b, landed]);

  const announce = (t: string) => { setLive(''); requestAnimationFrame(() => setLive(t)); };
  async function act(p: Person, ok: string, fn: () => Promise<Board>, optimistic?: (x: Person) => Person) {
    setPending(p.uuid);
    const prev = b;
    if (optimistic && b) setB({ ...b, people: b.people.map((x) => (x.uuid === p.uuid ? optimistic(x) : x)) });
    try { const r = await fn(); setB(r); setLanded(p.uuid); say(ok); announce(ok); }
    catch (e: any) { if (prev) setB(prev); say(`Échec : ${e.message}`); announce(`Échec : ${e.message}`); }
    setPending(null);
  }
  function drop(p: Person, col: Col) {
    if (col === 'ok' || col === 'dnd') {
      if (p.col === col) return;
      const off = (x: Person) => ({ ...x, col, dnd: col === 'dnd', fwd: col === 'ok' ? Object.fromEntries(KINDS.map((k) => [k, { ...x.fwd[k], enabled: false }])) as Record<Kind, Fw> : x.fwd });
      act(p, col === 'ok' ? `${p.who} est disponible : renvois et Ne pas déranger retirés` : `${p.who} : Ne pas déranger`,
        () => api<Board>(`${base}/${p.uuid}/state`, { method: 'PUT', body: { state: col } }), off);
      return;
    }
    setInsp({ uuid: p.uuid, focus: col === 'fwd' ? 'unconditional' : 'cond', n: Date.now() });
    announce(`${p.who} : ${col === 'fwd' ? 'choisis où renvoyer ses appels' : 'choisis quand et vers où renvoyer'} dans le panneau à droite`);
  }

  // ===== Glisser à la souris ou au doigt (poignée) =====
  function move(e: PointerEvent) {
    const d = drag.current; if (!d) return;
    d.x = e.clientX / d.z; d.y = e.clientY / d.z;
    if (!d.on) { if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 6) return; d.on = true; setDragging(d.p); document.body.classList.add('pz-grabbing'); }
    if (ghost.current) ghost.current.style.transform = `translate(${d.x - d.ox}px, ${d.y - d.oy}px) rotate(-2deg) scale(1.04)`;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-col]') as HTMLElement | null;
    const col = (el?.dataset.col as Col | undefined) ?? null;
    if (col !== overRef.current) { overRef.current = col; setOver(col); }
  }
  function end(apply: boolean) {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onCancel); window.removeEventListener('keydown', onEsc);
    const d = drag.current; drag.current = null; const col = overRef.current;
    document.body.classList.remove('pz-grabbing'); setDragging(null); setOver(null); overRef.current = null;
    if (d?.on) { swallow.current = true; setTimeout(() => { swallow.current = false; }, 0); if (apply && col) drop(d.p, col); }
  }
  function onUp() { end(true); }
  function onCancel() { end(false); }
  function onEsc(e: KeyboardEvent) { if (e.key === 'Escape') end(false); }
  function down(e: React.PointerEvent<HTMLButtonElement>, p: Person) {
    if (e.button !== 0 || pending) return;
    if (e.pointerType !== 'mouse' && !(e.target as HTMLElement).closest('.pz-grip')) return;
    const r = e.currentTarget.getBoundingClientRect(), z = zoomOf(e.currentTarget);
    drag.current = { p, z, sx: e.clientX, sy: e.clientY, ox: (e.clientX - r.left) / z, oy: (e.clientY - r.top) / z, w: r.width / z, x: e.clientX / z, y: e.clientY / z, on: false };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onCancel); window.addEventListener('keydown', onEsc);
  }
  useEffect(() => () => { window.removeEventListener('pointermove', move); document.body.classList.remove('pz-grabbing'); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ===== Clavier : Espace pour saisir, flèches pour choisir la colonne, Entrée pour déposer =====
  // hush : le relâchement de la touche ne doit pas ouvrir l'inspecteur.
  const hush = () => { swallow.current = true; setTimeout(() => { swallow.current = false; }, 400); };
  function key(e: React.KeyboardEvent<HTMLButtonElement>, p: Person) {
    const order = COLS.map((c) => c.k);
    if (!kb || kb.uuid !== p.uuid) {
      if (e.key === ' ') { e.preventDefault(); hush(); setKb({ uuid: p.uuid, col: p.col }); announce(`${p.who} saisi, dans ${colL(p.col)}. Flèches gauche et droite pour choisir la colonne, Entrée pour déposer, Échap pour annuler.`); }
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); const i = order.indexOf(kb.col); const n = order[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : order.length - 1)) % order.length];
      setKb({ uuid: p.uuid, col: n }); announce(colL(n));
    } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); hush(); const c = kb.col; setKb(null); if (c === p.col) announce('Rien n’a changé'); else drop(p, c); }
    else if (e.key === 'Escape' || e.key === 'Tab') { if (e.key === 'Escape') e.preventDefault(); setKb(null); announce('Déplacement annulé'); }
  }

  if (err) return <><Bar onReload={load} /><p className="err">{err}</p></>;
  if (!b) return <><Bar onReload={load} /><p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture des présences dans Wazo…</p></>;
  const target = dragging ? over : kb ? kb.col : null;
  const moving = dragging?.uuid ?? kb?.uuid ?? null;
  const sel = insp ? b.people.find((p) => p.uuid === insp.uuid) ?? null : null;
  const d0 = drag.current;

  return (
    <div className={`pz ${moving ? 'moving' : ''}`}>
      <Bar onReload={load} rules={b.rules} />
      {b.out.msg && (
        <div className="pz-out" role="status"><TriangleAlert size={16} /><b>{b.out.msg}</b>
          {b.out.canLink && <button className="btn sm2" disabled={pending === 'link'} onClick={async () => { setPending('link'); try { await api(`/clients/${id}/raccordement/reparer`, { method: 'POST', body: {} }); await load(); say('Raccordement réparé'); } catch (e: any) { say(`Échec : ${e.message}`); } setPending(null); }}>
            {pending === 'link' ? <Loader2 size={14} className="spin" /> : <Link2 size={14} />}Réparer</button>}
        </div>)}
      <div className={`pz-main ${sel ? 'open' : ''}`}>
        <div className="prc pz-board" role="list" aria-label="Présence des personnes, par état">
          {COLS.map((c) => {
            const people = b.people.filter((p) => p.col === c.k);
            return (
              <div key={c.k} data-col={c.k} role="listitem" className={`pcol pz-col ${c.tc} ${target === c.k ? 'over' : ''} ${moving ? 'can' : ''}`} aria-label={`${c.l}, ${people.length} personne${people.length > 1 ? 's' : ''}`}>
                <div className={`node ${c.tc}`}><span className="ni"><c.I size={16} /></span><span className="nt"><b>{c.l} <span className="pz-n num">{people.length}</span></b></span></div>
                <div className="pz-drop" aria-hidden="true">{c.drop}</div>
                <div className="pus">
                  {people.length === 0 && <span className="mute pz-none">Personne</span>}
                  {people.map((p) => (
                    <button key={`${p.uuid}-${p.col}`} data-uuid={p.uuid} className={`pu pz-card ${p.warn ? 'warn' : ''} ${moving === p.uuid ? 'lift' : ''} ${sel?.uuid === p.uuid ? 'sel' : ''} ${landed === p.uuid ? 'landed' : ''}`}
                      aria-label={`${p.who}${p.ext ? `, poste ${p.ext}` : ''}, ${c.l}${short(p) ? `, ${short(p)}` : ''}${p.warn ? `. Attention : ${p.warn}` : ''}. Entrée pour modifier, Espace pour déplacer.`}
                      aria-pressed={kb?.uuid === p.uuid ? true : undefined} disabled={pending === p.uuid}
                      onPointerDown={(e) => down(e, p)} onKeyDown={(e) => key(e, p)} onBlur={() => kb?.uuid === p.uuid && setKb(null)}
                      onClick={() => { if (swallow.current) { swallow.current = false; return; } if (kb) return; setInsp({ uuid: p.uuid, focus: null, n: Date.now() }); }}>
                      <span className="pz-grip" aria-hidden="true"><GripVertical size={14} /></span>
                      <Av who={p.who} />
                      <span className="pz-t"><b>{p.who}</b>{p.ext && <small className="mono">{p.ext}</small>}
                        {short(p) && <small className="pz-to">{short(p)}</small>}
                        {p.warn && <small className="pz-w one" title={p.warn}><TriangleAlert size={12} /><span>{p.warn}</span></small>}</span>
                      {pending === p.uuid ? <Loader2 size={14} className="spin" /> : p.st !== 'none' && <span className={`dot ${p.st}`} />}
                    </button>))}
                </div>
              </div>);
          })}
        </div>
        {sel && <Inspector key={`${sel.uuid}-${insp!.n}`} base={base} p={sel} b={b} focus={insp!.focus} say={say} fb={fallback?.(sel.ext) ?? null} onClose={() => setInsp(null)} onSaved={(r) => { setB(r); setLanded(sel.uuid); setInsp((i) => i && { ...i, focus: null, n: Date.now() }); }} />}
      </div>
      <p className="pz-sr" aria-live="assertive">{live}</p>
      {/* Hors des blocs animés (transform) : sinon position: fixed ne suit plus le pointeur. */}
      {dragging && d0 && createPortal(
        <div ref={ghost} className="pz-ghost" style={{ width: d0.w, transform: `translate(${d0.x - d0.ox}px, ${d0.y - d0.oy}px) rotate(-2deg) scale(1.04)` }} aria-hidden="true">
          <span className="pu pz-card"><span className="pz-grip"><GripVertical size={14} /></span><Av who={dragging.who} /><span className="pz-t"><b>{dragging.who}</b>{over && <small className="pz-to">{COLS.find((c) => c.k === over)!.drop}</small>}</span></span>
        </div>, document.querySelector('.app') ?? document.body)}
    </div>
  );
}

function Bar({ onReload, rules }: { onReload: () => void; rules?: string[] }) {
  return <div className="opsbar"><span>{rules && <Help label="Règles des numéros de renvoi" lines={rules} />}</span><button className="btn ghost sm2" onClick={onReload} aria-label="Relire dans Wazo"><RefreshCw size={14} />Relire</button></div>;
}

// ===== Inspecteur : Ne pas déranger et les trois renvois =====
function Inspector({ base, p, b, focus, say, fb, onClose, onSaved }: { base: string; p: Person; b: Board; focus: Kind | 'cond' | null; say: (t: string) => void; fb: { l: string; go: () => void } | null; onClose: () => void; onSaved: (b: Board) => void }) {
  const init = (): Draft => {
    const d = draftOf(p);
    if (focus === 'unconditional') { d.dnd = false; d.f.unconditional.on = true; }
    if (focus === 'cond') { d.dnd = false; d.f.unconditional.on = false; if (!d.f.busy.on && !d.f.noanswer.on) d.f.noanswer.on = true; }
    return d;
  };
  const [d, setD] = useState<Draft>(init);
  const [pick, setPick] = useState<Kind | null>(() => (focus === 'unconditional' && !p.fwd.unconditional.dest ? 'unconditional' : focus === 'cond' && !p.fwd.noanswer.dest && !p.fwd.busy.enabled ? 'noanswer' : null));
  const [checks, setChecks] = useState<Partial<Record<Kind, Check | null>>>({});
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus(); }, []);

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
    <aside className="pz-insp" aria-labelledby="pz-h" onKeyDown={(e) => { if (e.key === 'Escape' && !pick) { e.stopPropagation(); onClose(); } }}>
      <header className="pz-ih"><Av who={p.who} /><div><h3 id="pz-h" tabIndex={-1} ref={head}>{p.who}</h3><small>{p.ext ? <>Poste <span className="mono">{p.ext}</span> · </> : null}{colL(p.col)}</small></div>
        <button className="ico" onClick={onClose} aria-label="Fermer le panneau"><X size={16} /></button></header>

      <div className={`pz-row ${d.dnd ? 'on' : ''}`}>
        <Switch on={d.dnd} onChange={(v) => setD({ ...d, dnd: v })} label="Ne pas déranger" />
        <span className="pz-rt"><b>Ne pas déranger</b></span>
      </div>
      {KINDS.map((k) => (
        <FwdRow key={k} k={k} base={base} p={p} b={b} row={d.f[k]} stored={p.fwd[k]} picking={pick === k} focus={focus === k || (focus === 'cond' && k !== 'unconditional')}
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
        <button className="btn ghost sm2" onClick={onClose}>Fermer</button>
        <button className="btn pri sm2" disabled={!dirty || !!missing || !!blocked || saving} onClick={save}>{saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />}Enregistrer</button>
      </footer>
    </aside>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`pz-sw ${on ? 'on' : ''}`} onClick={() => onChange(!on)}><i /></button>;
}

function FwdRow({ k, base, p, b, row, stored, picking, focus, onToggle, onPick, onChoose, onConfirm, onClosePick, onCheck }: {
  k: Kind; base: string; p: Person; b: Board; row: Row; stored: Fw; picking: boolean; focus: boolean; onToggle: (v: boolean) => void; onPick: () => void;
  onChoose: (s: Sel, confirm: boolean) => void; onConfirm: (v: boolean) => void; onClosePick: () => void; onCheck: (c: Check | null) => void;
}) {
  const ext = row.sel?.type === 'ext' ? row.sel.number : '';
  const { res } = useCheck(base, p.uuid, ext);
  useEffect(() => { onCheck(ext ? res : null); }, [ext, res]); // eslint-disable-line react-hooks/exhaustive-deps
  const same = JSON.stringify(row.sel) === JSON.stringify(selOf(stored));
  const warns = [...new Set([row.on && res && res.status !== 'refused' ? res.warn : null, row.on && same ? stored.warn : null].filter(Boolean) as string[])];
  const I = row.sel ? DI[row.sel.type] : PhoneForwarded;
  return (
    <div className={`pz-row ${row.on ? 'on' : ''} ${focus ? 'focus' : ''}`}>
      <Switch on={row.on} onChange={onToggle} label={KL[k].l} />
      <span className="pz-rt"><b>{KL[k].l}</b>
        <button className={`pz-dest ${row.sel ? '' : 'empty'}`} onClick={onPick} aria-expanded={picking} aria-label={`Destination du ${KL[k].l.toLowerCase()} : ${row.sel?.label ?? 'à choisir'}`}>
          <I size={14} /><span>{row.sel ? row.sel.label : 'Choisir une destination'}</span></button>
        {row.on && res?.status === 'refused' && <small className="pz-bad" role="alert"><Ban size={12} />{res.msg}</small>}
        {row.on && res?.status === 'confirm' && <label className="pz-conf"><input type="checkbox" checked={row.confirm} onChange={(e) => onConfirm(e.target.checked)} /><span>{res.msg} <b>Je valide</b></span></label>}
        {warns.map((w) => <small className="pz-w one" key={w} title={w} role="status"><TriangleAlert size={12} /><span>{w}</span></small>)}
      </span>
      {picking && <Picker base={base} p={p} b={b} onChoose={onChoose} onClose={onClosePick} />}
    </div>
  );
}

function Picker({ base, p, b, onChoose, onClose }: { base: string; p: Person; b: Board; onChoose: (s: Sel, confirm: boolean) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'user' | 'group' | 'vm' | 'ext'>('user');
  const [q, setQ] = useState('');
  const [num, setNum] = useState('');
  const [ok, setOk] = useState(false);
  const { res, loading } = useCheck(base, p.uuid, tab === 'ext' ? num : '');
  useEffect(() => setOk(false), [num]);
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const people = b.colleagues.filter((c) => c.uuid !== p.uuid && (norm(c.who).includes(norm(q)) || c.ext.includes(q)));
  const can = res && !loading && (res.status === 'ok' || (res.status === 'confirm' && ok));
  const tabs = [['user', 'Collègue', UserRound], ['group', 'Groupe', Users], ['vm', 'Messagerie', Voicemail], ['ext', 'Numéro', Hash]] as const;
  return (
    <Pop onClose={onClose}><div className="pz-pick" role="dialog" aria-label="Choisir la destination" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="seg" role="tablist">{tabs.map(([t, l, I]) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}><I size={13} />{l}</button>)}</div>
      {tab === 'user' && (<>
        <label className="pz-q"><Search size={14} /><input className="in" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom ou poste" aria-label="Rechercher un collègue" /></label>
        <div className="pz-list">{people.length === 0 ? <span className="mute">Aucun collègue ne correspond.</span> : people.map((c) => (
          <button key={c.uuid} onClick={() => onChoose({ type: 'user', user: c.uuid, label: c.who }, false)}><Av who={c.who} /><span><b>{c.who}</b><small className="mono">{c.ext}</small></span>{c.st !== 'none' && <span className={`dot ${c.st}`} />}</button>))}</div>
      </>)}
      {tab === 'group' && <div className="pz-list">{b.groups.length === 0 ? <span className="mute">Aucun groupe avec un numéro chez ce client.</span> : b.groups.map((g) => (
        <button key={g.id} onClick={() => onChoose({ type: 'group', group: g.id, label: g.name }, false)}><span className="ni t-route"><Users size={14} /></span><span><b>{g.name}</b><small className="mono">{g.ext}</small></span></button>))}</div>}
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
    </div></Pop>
  );
}
