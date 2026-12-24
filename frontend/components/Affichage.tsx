'use client';
// Réglages d'affichage : design, icônes, lecture et confort.
import { useRef } from 'react';
import { FONTS, ICOS, MODES, SKINS, TXTS, isAmb, type Flag, type Ico, type Skin } from '@/lib/display';
import { useDisplay } from './DisplayProvider';
import { Accessibility, GitFork, Home, IconFamily, Phone, Shield, Users, Voicemail, X } from './icons';

const PREVIEW = [Home, Users, Phone, GitFork, Voicemail, Shield];

function Choice<K extends 'mode' | 'txt' | 'font'>({ k, label, items }: { k: K; label: string; items: readonly (readonly [string | number, string])[] }) {
  const { d, set } = useDisplay();
  return <div className="ufl" role="group" aria-label={label}><span>{label}</span><span className="seg">{items.map(([v, l]) =>
    <button key={v} type="button" className={d[k] === v ? 'on' : ''} aria-pressed={d[k] === v} onClick={() => set({ [k]: v })}>{l}</button>)}</span></div>;
}
function Switch({ k, l }: { k: Flag; l: string }) {
  const { d, set } = useDisplay();
  return <div className="vor"><span className="vol"><b>{l}</b></span><button type="button" className={`swo ${d[k] ? 'on' : ''}`} role="switch" aria-checked={d[k]} aria-label={l} onClick={() => set({ [k]: !d[k] })}><i /></button></div>;
}

// Lecture et confort : aussi proposés sur la page de connexion.
export function Reading() {
  return (<>
    <section><h2 className="uh">Lecture</h2>
      <div className="ugrid"><Choice k="txt" label="Taille du texte" items={TXTS} /><Choice k="font" label="Police" items={FONTS} /></div>
      <div className="usws"><Switch k="hc" l="Contraste renforcé" /><Switch k="air" l="Texte plus espacé" /><Switch k="under" l="Liens soulignés" /></div></section>
    <section><h2 className="uh">Confort</h2>
      <div className="usws"><Switch k="calm" l="Arrêter les animations" /><Switch k="grand" l="Boutons plus grands" /><Switch k="noico" l="Masquer les icônes à côté du texte" /></div></section>
  </>);
}

// Avant la connexion : les aides à la lecture dans une fenêtre, sans changer de page.
export function ReadingButton() {
  const dlg = useRef<HTMLDialogElement>(null);
  return (<>
    <button type="button" className="btn sm2 uacc" onClick={() => dlg.current?.showModal()}><Accessibility size={16} />Affichage et accessibilité</button>
    <dialog ref={dlg} className="udl" aria-label="Affichage et accessibilité" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="udlin"><header><h2>Affichage et accessibilité</h2><button type="button" className="ico" onClick={() => dlg.current?.close()} aria-label="Fermer"><X size={18} /></button></header>
        <Choice k="mode" label="Luminosité" items={MODES} /><Reading /></div>
    </dialog>
  </>);
}

// onPick : design et icônes gardés ailleurs que sur le compte (espace client).
export function Looks({ onPick }: { onPick?: (p: { skin?: Skin; ico?: Ico }) => void }) {
  const { d, set } = useDisplay();
  const pick = (p: { skin?: Skin; ico?: Ico }) => { set(p); onPick?.(p); };
  return (<>
    <section><h2 className="uh">Design</h2>
      <div className="ucards">{SKINS.map(([k, l]) => (
        <button key={k} type="button" className={`ucard ${d.skin === k ? 'on' : ''}`} aria-pressed={d.skin === k} onClick={() => pick({ skin: k })}>
          <span className={`upv ${isAmb(k) && k !== 'braise' ? 'upv-amb ' : ''}upv-${k}`} aria-hidden="true"><i className="u1"><s /><s /><s /></i><i className="u2"><b /><s /><s /><u /></i></span><span>{l}</span></button>))}</div>
      <Choice k="mode" label="Luminosité" items={MODES} /></section>
    <section><h2 className="uh">Icônes</h2>
      <div className="ucards">{ICOS.map(([k, l]) => (
        <button key={k} type="button" className={`ucard ${d.ico === k ? 'on' : ''}`} aria-pressed={d.ico === k} onClick={() => pick({ ico: k })}>
          <span className={`uic uic-${k}`} aria-hidden="true"><IconFamily ico={k as Ico}>{PREVIEW.map((I, i) => <I key={i} size={20} />)}</IconFamily></span><span>{l}</span></button>))}</div></section>
  </>);
}
