'use client';
// Choix d'une destination (modèle PK du moteur) : type, puis élément, ou
// numéro externe à saisir. Même gabarit que dans les fiches des services.
import { Check, Plus } from '@/components/icons';
import { GrpOrFile } from '@/components/Help';
import { ICON } from './plan';

const TL: [string, string][] = [['grp', 'Groupe'], ['files', 'File'], ['svi', 'SVI'], ['user', 'Utilisateur'], ['vm', 'Boîte vocale'], ['snd', 'Annonce'], ['dir', 'Annuaire'], ['plan', 'Plan d’appel'], ['ext', 'Numéro externe'], ['hang', 'Raccrocher']];

export function DestPicker({ dp }: { dp: any }) {
  return (
    <div className="dpk sx-dpk" role="group" aria-label="Choisir une destination">
      <div className="dph"><span className="pk">Destination</span><b>{dp.title}</b><small>Actuellement : {dp.cur}</small></div>
      <div className="dpt">{TL.filter(([t]) => dp.av[t]).map(([t, l]) => { const I = ICON[t]; return <button key={t} type="button" className={dp.tc[t]} aria-pressed={dp.tc[t] === 'on'} onClick={dp.tp[t]}><I size={14} />{l}</button>; })}{(dp.av.grp && dp.av.files) && <GrpOrFile t={dp.tc.files === 'on' ? 'files' : 'grp'} />}</div>
      <div className="dpl stg">
        {dp.items.map((o: any, i: number) => (
          <button key={i} type="button" className={`dpi ${o.cls}`} aria-pressed={o.cur === 'true'} onClick={o.pick}>
            <span className="dpx"><b>{o.l}</b><small>{o.sub}</small></span><span className="dpc"><Check size={14} /></span></button>))}
        {dp.canNew && <button type="button" className="dpi new" onClick={dp.mk}><Plus size={15} /><span className="dpx"><b>{dp.newL}</b></span></button>}
      </div>
      {dp.isExt && <label className="fl"><span>Numéro vers lequel transférer</span><input className="in mono" inputMode="tel" placeholder="06 12 34 56 78" value={dp.extVal} onChange={dp.setExt} /></label>}
      {dp.none && <p className="mute">Rien de ce type pour l’instant.</p>}
    </div>
  );
}
