'use client';
// Réglages d'une boîte vocale (brouillon) : les mêmes dans « Options des messageries »
// et dans la fiche d'une personne. Données et actions : vmOpts du moteur.
import { Clock, Lock, ScrollText } from '@/components/icons';

export function Sw({ l, sub, v }: { l: string; sub?: string; v: any }) {
  return <div className="vor"><span className="vol"><b>{l}</b>{sub && <small>{sub}</small>}</span><button className={`swo ${v.cls}`} role="switch" aria-checked={v.a} aria-label={l} onClick={v.t}><i /></button></div>;
}
function Seg({ l, o }: { l: string; o: any[] }) {
  return <div className="vor col"><span className="vol"><b>{l}</b></span><span className="seg" role="group" aria-label={l}>{o.map((x, i) => <button key={i} className={x.cls} aria-pressed={x.cur} onClick={x.pick}>{x.l}</button>)}</span></div>;
}

export function VmOptions({ o }: { o: any }) {
  return (
    <div className={`vog stg ${o.chg}`}>
      <section className="vos"><h3 aria-level={2}><Lock size={15} />Accès</h3><Sw l="Demander le code" sub="Même depuis le poste de la personne" v={o.ask} /></section>
      <section className="vos"><h3 aria-level={2}><Clock size={15} />Messages</h3><Seg l="Messages gardés" o={o.maxm} /><Seg l="Langue des annonces" o={o.lang} /></section>
      <section className="vos"><h3 aria-level={2}><ScrollText size={15} />Notifications</h3><Sw l="Copie par e-mail" v={o.mail} />
        {o.mailOn && <label className="fl" style={{ padding: '6px 0 10px' }}><span>Adresse qui reçoit les messages</span><input className="in" type="email" value={o.email} onChange={o.setEmail} placeholder="accueil@exemple.fr" /></label>}
        <Sw l="Joindre le message audio" sub="Fichier joint à l’e-mail" v={o.attach} /><Sw l="Supprimer après l’envoi par e-mail" sub="La boîte reste vide sur le poste" v={o.del} /></section>
    </div>
  );
}
