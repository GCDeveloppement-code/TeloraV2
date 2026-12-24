'use client';
// Fiche utilisateur, dans l'inspecteur : numéro présenté en sortie, e-mail et mobile.
// Tout passe par le brouillon (setD du moteur) et part vers Wazo à la publication.
import { useEffect, useRef, useState } from 'react';
import { AtSign, EyeOff, Hash, PhoneOutgoing, Smartphone, Star } from '@/components/icons';
import { Help } from '@/components/Help';
import type { UserLineVM } from '@/lib/user-line';
import './user-line.css';

export function UserLine({ u }: { u: UserLineVM }) {
  // « Autre numéro » : ouvert d'office si le numéro actuel n'est pas dans la liste.
  const [free, setFree] = useState(!u.known);
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { setFree(!u.known); }, [u.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Rien ne change dans le brouillon tant qu'aucun numéro n'est saisi.
  const openFree = () => { setFree(true); setTimeout(() => inp.current?.focus(), 30); };
  const freeVal = u.cid === 'default' || u.cid === 'anonymous' ? '' : u.cid;

  return (
    <>
      <section className="eds ul-s">
        <h3 aria-level={2}><PhoneOutgoing size={15} aria-hidden="true" />Numéro présenté
          <Help align="start" label="À propos du numéro présenté" text="Numéro affiché chez la personne appelée. « Numéro principal » suit la sortie du client. Un autre numéro doit appartenir au client chez l’opérateur, sinon l’appel peut être refusé." /></h3>
        <div className="kchips ul-c" role="radiogroup" aria-label="Numéro présenté">
          {u.opts.map((o) => (
            <button key={o.v} type="button" role="radio" aria-checked={o.on && !free} className={`chip pick ul-o ${o.on && !free ? 'on' : ''}`} onClick={() => { setFree(false); o.pick(); }}>
              {o.v === 'default' ? <Star size={12} aria-hidden="true" /> : o.v === 'anonymous' ? <EyeOff size={12} aria-hidden="true" /> : <Hash size={12} aria-hidden="true" />}
              <span className="ul-l"><b className={o.v === 'default' || o.v === 'anonymous' ? '' : 'mono'}>{o.l}</b><small>{o.sub}</small></span>
            </button>
          ))}
          <button type="button" role="radio" aria-checked={free} className={`chip pick ul-o ${free ? 'on' : ''}`} onClick={openFree}>
            <Hash size={12} aria-hidden="true" /><span className="ul-l"><b>Autre numéro</b><small>Saisie libre</small></span>
          </button>
        </div>
        {free && (
          <label className="fl ul-free"><span>Numéro à présenter</span>
            <input ref={inp} className={`in mono ${u.err.cid ? 'bad' : ''}`} inputMode="tel" autoComplete="off" maxLength={20} value={freeVal} placeholder="02 41 63 55 70" onChange={(e) => u.setCid(e.target.value)} aria-invalid={!!u.err.cid} /></label>
        )}
        {u.err.cid && <p className="hint err" role="alert">{u.err.cid}</p>}
      </section>
      <section className="eds ul-s">
        <h3 aria-level={2}><AtSign size={15} aria-hidden="true" />Coordonnées</h3>
        <div className="edg ul-g">
          <label className="fl"><span>E-mail</span>
            <input className={`in ${u.err.email ? 'bad' : ''}`} type="email" inputMode="email" autoComplete="off" maxLength={254} value={u.email} placeholder="prenom.nom@exemple.fr" onChange={(e) => u.setEmail(e.target.value)} aria-invalid={!!u.err.email} /></label>
          <label className="fl"><span><Smartphone size={12} aria-hidden="true" style={{ verticalAlign: '-1px', marginRight: 4 }} />Mobile</span>
            <input className={`in mono ${u.err.mob ? 'bad' : ''}`} inputMode="tel" autoComplete="off" maxLength={24} value={u.mob} placeholder="06 12 34 56 78" onChange={(e) => u.setMob(e.target.value)} aria-invalid={!!u.err.mob} /></label>
        </div>
        {(u.err.email || u.err.mob) && <p className="hint err" role="alert">{[u.err.email, u.err.mob].filter(Boolean).join(' ')}</p>}
      </section>
    </>
  );
}
