'use client';
// Choix d'un modèle d'installation et des personnes, à la création d'un client comme sur sa fiche.
import { Plus, Trash2 } from '@/components/icons';
import { Q } from '@/components/ops/rk-ui';
import { pasted, type Pick, type PRow, row, summary, switchTo, type Template } from './templates';
import './templates.css';

export interface Known { key: string; who: string; ext: string }
export function TemplateFields({ list, v, set, none, known = [] }: { list: Template[]; v: Pick; set: (v: Pick) => void; none?: boolean; known?: Known[] }) {
  const T = list.find((t) => t.id === v.tpl);
  const up = (id: number, x: Partial<PRow>) => set({ ...v, rows: v.rows.map((r) => (r.id === id ? { ...r, ...x } : r)) });
  const paste = (e: React.ClipboardEvent, r: PRow) => {
    const t = e.clipboardData.getData('text'); if (!T || !/[\n\t]/.test(t.trim())) return;
    e.preventDefault(); const l = pasted(t, T, r.role), i = v.rows.findIndex((x) => x.id === r.id);
    // Les lignes collées remplissent les lignes vides qui suivent, puis s'ajoutent.
    const rest = v.rows.slice(i + 1); let k = l.length - 1; while (k > 0 && rest.length && !rest[0].who.trim()) { rest.shift(); k--; }
    set({ ...v, rows: [...v.rows.slice(0, i), ...l, ...rest] });
  };
  const roles = T?.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>);
  return (
    <div className="tpf full">
      <div className="tpc" role="radiogroup" aria-label="Modèle d’installation">
        {none && <button type="button" role="radio" aria-checked={!v.tpl} className={`tpo ${v.tpl ? '' : 'on'}`} onClick={() => set(switchTo(undefined, v))}><b>Aucun</b><small>Client vide</small></button>}
        {list.map((t) => <button key={t.id} type="button" role="radio" aria-checked={v.tpl === t.id} className={`tpo ${v.tpl === t.id ? 'on' : ''}`} onClick={() => v.tpl !== t.id && set(switchTo(t, v, !known.length))}><b>{t.l}</b><small>{summary(t)}</small></button>)}
      </div>
      {T && <>
        {known.length > 0 && <section aria-label="Utilisateurs du client"><h3 aria-level={2} className="tph">Utilisateurs du client</h3>
          <div className="tpk">{known.map((u) => <label key={u.key} className="tpu"><span><b>{u.who}</b><small className="num">{u.ext}</small></span>
            <select className="in" value={v.roles[u.key] ?? ''} onChange={(e) => set({ ...v, roles: { ...v.roles, [u.key]: e.target.value } })} aria-label={`Rôle de ${u.who}`}><option value="">Aucun rôle</option>{roles}</select></label>)}</div></section>}
        <section aria-label="Personnes à créer"><h3 aria-level={2} className="tph">{known.length ? 'Personnes à créer' : 'Personnes'}<Q t="Une ligne sans nom est ignorée. Sans numéro, le premier numéro libre est donné. Une liste copiée d’un tableur (nom, numéro, rôle) se colle dans un nom." /></h3>
          <div className="tpr">{v.rows.map((r, i) => <div key={r.id} className="tpl">
            <input className="in" value={r.who} maxLength={120} placeholder="Prénom Nom" onChange={(e) => up(r.id, { who: e.target.value })} onPaste={(e) => paste(e, r)} aria-label={`Nom, personne ${i + 1}`} />
            <select className="in" value={r.role} onChange={(e) => up(r.id, { role: e.target.value })} aria-label={`Rôle, personne ${i + 1}`}>{roles}<option value="">Aucun rôle</option></select>
            <input className="in num" value={r.ext} inputMode="numeric" placeholder="Auto" onChange={(e) => up(r.id, { ext: e.target.value.replace(/\D/g, '').slice(0, 6) })} aria-label={`Numéro interne, personne ${i + 1}`} />
            <button type="button" className="ico" onClick={() => set({ ...v, rows: v.rows.filter((x) => x.id !== r.id) })} aria-label={`Retirer la personne ${i + 1}`}><Trash2 size={15} /></button></div>)}</div>
          <button type="button" className="btn sm2" disabled={v.rows.length >= 150} onClick={() => set({ ...v, rows: [...v.rows, row(v.rows[v.rows.length - 1]?.role ?? T.roles[0]?.id ?? '')] })}><Plus size={14} />Ajouter une personne</button></section>
      </>}
    </div>);
}
