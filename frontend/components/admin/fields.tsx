'use client';
// Champs de la page Admin : une ligne par réglage (libellé, aide « ? », champ, retour à l'origine).
import { RotateCcw } from '@/components/icons';
import { Q, Sw, useDrag } from '@/components/ops/rk-ui';

export type SetT = 'int' | 'bool' | 'text' | 'choice' | 'list' | 'secret' | 'json';
export interface Setting { k: string; sec: string; l: string; t: SetT; unit?: string; min?: number; max?: number; o?: [string, string][]; q?: string; ph?: string; code?: boolean; def: any; base: any; value: any; set?: boolean; source: 'admin' | 'env' | 'def'; at: string | null; by: string | null; broken: boolean }
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const when = (d: string) => new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function Row({ k, l, q, mod, hit, wide, err, title, onReset, children }: { k: string; l: string; q?: string; mod?: boolean; hit?: string | null; wide?: boolean; err?: string | null; title?: string; onReset?: () => void; children: React.ReactNode }) {
  return (
    <div className={`adr ${wide ? 'wide' : ''} ${mod ? 'mod' : ''} ${hit === k ? 'hit' : ''}`} data-k={k}>
      <span className="adl" title={title}>{l}{q && <Q t={q} />}</span>
      <span className="adc">{children}{err && <small className="ade">{err}</small>}</span>
      {onReset ? <button type="button" className="ico adz" onClick={onReset} aria-label={`${l} : valeur d’origine`} title="Valeur d’origine"><RotateCcw size={15} /></button> : <span className="adz" />}
    </div>);
}

export function NumField({ v, set, min, max, unit, label }: { v: string | number; set: (v: string) => void; min?: number; max?: number; unit?: string; label: string }) {
  return <span className="adn"><input className="in num" inputMode="numeric" value={v} onChange={(e) => set(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-label={label} title={min !== undefined ? `De ${min} à ${max}` : undefined} />{unit && <small>{unit}</small>}</span>;
}
export const numErr = (v: unknown, min?: number, max?: number) => (/^\d+$/.test(String(v)) && Number(v) >= (min ?? 0) && Number(v) <= (max ?? Infinity) ? null : `De ${min} à ${max}`);

export function Choices({ all, v, set, label }: { all: [string, string][]; v: string[]; set: (v: string[]) => void; label: string }) {
  return <span className="adch" role="group" aria-label={label}>{all.map(([k, l]) => <button key={k} type="button" className={`chip pick ${v.includes(k) ? 'on' : ''}`} aria-pressed={v.includes(k)} onClick={() => set(all.map(([x]) => x).filter((x) => (x === k ? !v.includes(k) : v.includes(x))))}>{l}</button>)}</span>;
}
// Liste ordonnée : glisser pour changer l'ordre, cliquer pour retirer ou ajouter (flèches au clavier).
export function Ordered({ all, v, set, label }: { all: string[]; v: string[]; set: (v: string[]) => void; label: string }) {
  const drag = useDrag<string>(v, set);
  const move = (c: string, by: number) => { const l = [...v]; const i = l.indexOf(c), j = i + by; if (j < 0 || j >= l.length) return; l.splice(i, 1); l.splice(j, 0, c); set(l); };
  return <span className="adch" role="group" aria-label={label}>
    {v.map((c, i) => { const { cls, ...d } = drag(c); return <button key={c} type="button" {...d} className={`chip pick on ${cls}`} title="Glisser pour changer l’ordre, cliquer pour retirer" onClick={() => v.length > 1 && set(v.filter((x) => x !== c))}
      onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); move(c, e.key === 'ArrowLeft' ? -1 : 1); } }}><b className="num">{i + 1}</b>{c}</button>; })}
    {all.filter((c) => !v.includes(c)).map((c) => <button key={c} type="button" className="chip pick" onClick={() => v.length < 8 && set([...v, c])}>{c}</button>)}</span>;
}

// Réglage simple, dessiné d'après le catalogue du serveur.
export function SettingRow({ s, draft, set, hit }: { s: Setting; draft: Record<string, any>; set: (k: string, v: any) => void; hit?: string | null }) {
  const mod = s.k in draft; const reset = draft[s.k] === null; const v = mod ? (reset ? s.base : draft[s.k]) : s.value;
  const put = (x: any) => set(s.k, x);
  return (
    <Row k={s.k} l={s.l} q={s.q} mod={mod} hit={hit} wide={s.t === 'list'} title={s.at ? `Modifié par ${s.by}, le ${when(s.at)}` : undefined} onReset={s.source === 'admin' && !reset ? () => set(s.k, null) : undefined}
      err={s.broken && !mod ? 'Valeur illisible, à saisir de nouveau' : s.t === 'int' && mod && !reset ? numErr(v, s.min, s.max) : null}>
      {s.t === 'int' ? <NumField v={v} set={(x) => put(x)} min={s.min} max={s.max} unit={s.unit} label={s.l} />
        : s.t === 'bool' ? <Sw on={!!v} set={put} label={s.l} />
        : s.t === 'list' ? (s.k === 'operators.codecs' ? <Ordered all={(s.o ?? []).map(([x]) => x)} v={v} set={put} label={s.l} /> : <Choices all={s.o ?? []} v={v} set={put} label={s.l} />)
        : s.t === 'choice' ? <select className="in" value={v} onChange={(e) => put(e.target.value)} aria-label={s.l}>{(s.o ?? []).map(([x, l]) => <option key={x} value={x}>{l}</option>)}</select>
        : s.t === 'secret' ? <><input className="in" type="password" autoComplete="new-password" value={mod && !reset ? v : ''} placeholder={reset ? 'Retiré' : s.set ? 'Défini, saisir pour remplacer' : 'À renseigner'} onChange={(e) => put(e.target.value || undefined)} aria-label={s.l} /></>
        : <input className="in" value={v ?? ''} placeholder={s.ph} onChange={(e) => put(e.target.value)} aria-label={s.l} />}
    </Row>);
}
