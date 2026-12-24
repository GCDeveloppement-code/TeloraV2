'use client';
// Formulaires de l'annuaire (équipes GC) : partenaire et client, en création
// comme en modification. Le serveur fait toutes les vérifications ; ici on
// guide la saisie et on affiche son message s'il refuse.
import { useState } from 'react';
import { Building2, Check, Link2, Loader2, Plus } from '@/components/icons';
import { api } from '@/lib/api';
import type { Partner } from '@/components/Shell';
import { TemplateFields } from '@/components/templates/TemplateFields';
import { useTemplates } from '@/components/templates/TemplateSheets';
import { people, type Pick } from '@/components/templates/templates';

// Teintes sobres et lisibles en mode jour comme en mode nuit.
export const PARTNER_COLORS = ['#C8323D', '#B4367A', '#7A3FC2', '#5B45C9', '#2F6FD6', '#0E7F73', '#3E7D2B', '#A86300', '#8A5A44', '#4B5563'];
const SYN = /^[A-Za-z0-9_-]{0,64}$/;
const digits = (v: string) => v.replace(/[\s.\-()]/g, '').replace(/^\+33|^0033/, '0');

function SynapseField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="fl"><span><Link2 size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />Identifiant Synapse <em className="opt">facultatif</em></span>
      <input className="in mono" value={value} onChange={(e) => onChange(e.target.value.trim())} maxLength={64} placeholder="Ex. CLI-4242, vide si absent" />
      {!SYN.test(value) && <small className="hint err">Lettres, chiffres, tirets et soulignés seulement.</small>}
    </label>);
}

export interface PartnerFormValue { id?: string; name: string; color: string; synapseId: string }

export function PartnerForm({ initial, onDone, onCancel }: { initial?: PartnerFormValue; onDone: (id: string, msg: string) => void; onCancel: () => void }) {
  const [f, setF] = useState<PartnerFormValue>(initial ?? { name: '', color: PARTNER_COLORS[0], synapseId: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const ok = f.name.trim().length >= 2 && SYN.test(f.synapseId);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ok || busy) return;
    setBusy(true); setErr('');
    try {
      const body = { name: f.name.trim(), color: f.color, synapseId: f.synapseId };
      if (f.id) { await api(`/partners/${f.id}`, { method: 'PATCH', body }); onDone(f.id, `${body.name} mis à jour`); }
      else { const r = await api<{ id: string; existing: boolean }>('/partners', { method: 'POST', body }); onDone(r.id, r.existing ? 'Ce partenaire existait déjà (même identifiant Synapse)' : `${body.name} ajouté`); }
    } catch (x: any) { setErr(x.message); }
    setBusy(false);
  }
  return (
    <form className="acf dirf" onSubmit={submit} style={{ ['--acc' as any]: f.color }}>
      <div className="dirh"><span className="mg pv" style={{ background: f.color }}>{f.name.trim().charAt(0).toUpperCase() || <Building2 size={14} />}</span>
        <div><b>{f.id ? 'Modifier le partenaire' : 'Nouveau partenaire'}</b></div></div>
      <label className="fl"><span>Nom du partenaire</span><input className="in" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus maxLength={80} placeholder="VIP Telecom" /></label>
      <SynapseField value={f.synapseId} onChange={(v) => setF({ ...f, synapseId: v })} />
      <div className="fl full"><span>Couleur de l’espace</span>
        <div className="sws" role="radiogroup" aria-label="Couleur">{PARTNER_COLORS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={f.color === c} aria-label={c} className={f.color === c ? 'on' : ''} style={{ background: c }} onClick={() => setF({ ...f, color: c })}>{f.color === c && <Check size={14} />}</button>))}</div></div>
      {err && <p className="hint err full" role="alert">{err}</p>}
      <div className="acfa">
        <button type="button" className="btn ghost" onClick={onCancel}>Annuler</button>
        <button type="submit" className="btn pri" disabled={!ok || busy}>{busy ? <Loader2 size={15} className="spin" /> : f.id ? <Check size={15} /> : <Plus size={15} />}{f.id ? 'Enregistrer' : 'Ajouter le partenaire'}</button>
      </div>
    </form>);
}

export interface ClientFormValue { id?: string; name: string; city: string; partnerId: string; mainNumber: string; internalNote: string; synapseId: string }

export function ClientForm({ partners, initial, onDone, onCancel }: { partners: Partner[]; initial?: ClientFormValue; onDone: (id: string, msg: string) => void; onCancel: () => void }) {
  const [f, setF] = useState<ClientFormValue>(initial ?? { name: '', city: '', partnerId: partners.length === 1 ? partners[0].id : '', mainNumber: '', internalNote: '', synapseId: '' });
  const { data: tpls } = useTemplates(!initial);
  const [t, setT] = useState<Pick>({ tpl: '', rows: [], roles: {}, wire: true });
  // Client déjà créé, mais modèle refusé : on reste ici pour corriger, sans le créer deux fois.
  const [made, setMade] = useState<{ id: string; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const num = digits(f.mainNumber);
  const numOk = !num || /^0[1-9]\d{8}$/.test(num);
  const ok = f.name.trim().length >= 2 && f.city.trim().length >= 1 && !!f.partnerId && numOk && SYN.test(f.synapseId);
  const p = partners.find((x) => x.id === f.partnerId);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ok || busy) return;
    setBusy(true); setErr('');
    try {
      const body = { name: f.name.trim(), city: f.city.trim(), partnerId: f.partnerId, mainNumber: f.mainNumber, internalNote: f.internalNote, synapseId: f.synapseId };
      if (f.id) { await api(`/clients/${f.id}`, { method: 'PATCH', body }); onDone(f.id, 'Fiche client mise à jour'); }
      else {
        const r = made ? { id: made.id, existing: false } : await api<{ id: string; existing: boolean }>('/clients', { method: 'POST', body });
        const msg = r.existing ? 'Ce client existait déjà (même identifiant Synapse)' : `${body.name} créé dans Wazo`;
        if (t.tpl && !r.existing) { setMade({ id: r.id, msg }); await api(`/clients/${r.id}/template`, { method: 'POST', body: { template: t.tpl, people: people(t), wire: true } }); }
        onDone(r.id, msg);
      }
    } catch (x: any) { setErr(x.message); }
    setBusy(false);
  }
  return (
    <form className="acf dirf" onSubmit={submit} style={p ? ({ ['--acc' as any]: p.color } as React.CSSProperties) : undefined}>
      <div className="dirh"><span className="mg pv" style={{ background: p?.color ?? 'var(--line)' }}>{p?.name.charAt(0) ?? '·'}</span>
        <div><b>{f.id ? 'Modifier la fiche client' : 'Nouveau client'}</b></div></div>
      <fieldset className="tpfs" disabled={!!made}>
      <label className="fl"><span>Partenaire</span><select className="in" value={f.partnerId} onChange={(e) => setF({ ...f, partnerId: e.target.value })} autoFocus={!f.id && !f.partnerId}>
        <option value="">Choisir le partenaire</option>{partners.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label className="fl"><span>Nom du client</span><input className="in" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus={!!f.partnerId && !f.id} maxLength={120} placeholder="Boulangerie Martin" /></label>
      <label className="fl"><span>Ville</span><input className="in" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} maxLength={80} placeholder="Cholet" /></label>
      <label className="fl"><span>Numéro principal <em className="opt">facultatif</em></span><input className="in mono" inputMode="tel" value={f.mainNumber} onChange={(e) => setF({ ...f, mainNumber: e.target.value })} maxLength={25} placeholder="02 41 00 00 00" />
        {!numOk && <small className="hint err">10 chiffres attendus.</small>}</label>
      <SynapseField value={f.synapseId} onChange={(v) => setF({ ...f, synapseId: v })} />
      <label className="fl"><span>Note interne GC <em className="opt">jamais vue par le partenaire</em></span><input className="in" value={f.internalNote} onChange={(e) => setF({ ...f, internalNote: e.target.value })} maxLength={500} placeholder="Bornes DECT au 1er étage" /></label>
      </fieldset>
      {!f.id && !!tpls?.length && <div className="fl full"><span>Modèle d’installation</span><TemplateFields list={tpls} v={t} set={setT} none={!made} /></div>}
      {err && <p className="hint err full" role="alert">{made ? `Client créé, modèle pas encore posé. ${err}` : err}</p>}
      <div className="acfa">
        {made ? <button type="button" className="btn ghost" onClick={() => onDone(made.id, made.msg)} disabled={busy}>Ouvrir sans modèle</button> : <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Annuler</button>}
        <button type="submit" className="btn pri" disabled={!ok || busy}>{busy ? <><Loader2 size={15} className="spin" />{f.id ? 'Enregistrement…' : made ? 'Pose du modèle…' : 'Création dans Wazo…'}</> : <>{f.id ? <Check size={15} /> : <Plus size={15} />}{f.id ? 'Enregistrer' : made ? 'Poser le modèle' : 'Créer le client'}</>}</button>
      </div>
    </form>);
}
