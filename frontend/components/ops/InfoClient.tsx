'use client';
// Onglet Info d'un client : le lien de son espace, ce qu'il peut y faire, qui il contacte,
// et le lien de provisioning de ses postes. Tout s'applique tout de suite.
import { useEffect, useState } from 'react';
import { ArrowRightLeft, BarChart3, CalendarClock, Check, Clock, Copy, Loader2, Lock, PhoneForwarded, PhoneMissed, RefreshCw, Settings2, Smartphone, Trash2, UserRound, Users, Voicemail } from '@/components/icons';
import { Pop } from '@/components/Pop';
import { api } from '@/lib/api';
import { ProvisioningCard } from './PostesTools';
import { Q } from './rk-ui';
import type { Perm } from '@/components/portal/parts';
import './info-client.css';


type Access = { url: string; enabled: boolean; perms: Record<Perm, boolean>; contactEmail: string; contactPhone: string; lockedUntil: string | null; lastLoginAt: string | null; ready: boolean; setupExpiresAt: string | null };
type View = { access: Access | null; closures: { id: string; label: string; fromDay: string; toDay: string }[] };

// Par groupe : ce que le client voit, puis ce qu'il fait.
const PERMS: [string, [Perm, string, typeof Lock, string?][]][] = [['Le client voit', [['stats', 'Chiffres des appels', BarChart3], ['log', 'Journal et export des appels', ArrowRightLeft], ['miss', 'Appels à rappeler', PhoneMissed], ['people', 'Noms et chiffres par salarié', Users, 'Données personnelles des salariés : le client doit les avoir informés. Coupé, l’espace n’affiche ni nom de salarié, ni ligne directe.']]],
  ['Le client peut', [['open', 'Fermer et rouvrir', Lock], ['hours', 'Régler ses heures d’ouverture', Clock, 'Les horaires suivis par le plan d’appel. Le changement s’applique tout de suite et apparaît dans les versions, où il peut être annulé.'], ['exc', 'Prévoir une fermeture', CalendarClock], ['fwd', 'Régler les renvois', PhoneForwarded], ['vm', 'Écouter les messages partagés', Voicemail], ['phone', 'Choisir sonnerie et fond d’écran', Smartphone, 'Sur ses téléphones fixes Yealink. Le fond d’écran demande un écran couleur.'], ['look', 'Personnaliser son espace', Settings2, 'Design, icônes, nom, logo et blocs de la vue d’ensemble. Coupé, l’espace reprend son apparence d’origine.']]]];
const at = (d: string) => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

function stateOf(a: Access): [string, string] {
  if (!a.enabled) return ['', 'Coupé'];
  if (a.lockedUntil) return ['off', `Bloqué après trop d’erreurs, jusqu’au ${at(a.lockedUntil)}`];
  if (a.ready) return ['ok', a.lastLoginAt ? `Actif, dernière connexion le ${at(a.lastLoginAt)}` : 'Actif'];
  if (new Date(a.setupExpiresAt!).getTime() < Date.now()) return ['off', 'Lien expiré sans avoir servi'];
  return ['warn', `À activer par le client avant le ${at(a.setupExpiresAt!)}`];
}

export function InfoClient({ id, isGc, say, onDone }: { id: string; isGc: boolean; say: (t: string) => void; onDone: () => void }) {
  return <div className="inf">{isGc && <PortalAccess id={id} say={say} onDone={onDone} />}<ProvisioningCard id={id} /></div>;
}

function PortalAccess({ id, say, onDone }: { id: string; say: (t: string) => void; onDone: () => void }) {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const [copied, setCopied] = useState(false);
  const [phone, setPhone] = useState(''), [email, setEmail] = useState('');
  const base = `/clients/${id}/portal`;
  const put = (r: View) => { setV(r); setPhone(r.access?.contactPhone ?? ''); setEmail(r.access?.contactEmail ?? ''); };
  useEffect(() => { api<View>(base).then(put).catch((e) => setErr(e.message)); }, [base]);

  async function run(path: string, method: string, body: unknown, done: string) {
    if (busy) return;
    setBusy(true);
    try { put(await api<View>(base + path, { method, body })); say(done); onDone(); } catch (e: any) { say(e.message); }
    setBusy(false);
  }
  const a = v?.access;
  const [tone, label] = a ? stateOf(a) : ['', ''];
  const dirty = !!a && (phone !== a.contactPhone || email !== a.contactEmail);

  return (
    <section className="inf-card" aria-labelledby="inf-esp">
      <header><span className="ni"><UserRound size={16} /></span>
        <h2 id="inf-esp">Espace client<Q t="Une page à part, au nom du partenaire, où le client suit ses appels et règle le quotidien de sa téléphonie. À la première visite, il choisit son mot de passe et active la double authentification, demandés ensuite à chaque connexion." /></h2>
        {a && <button type="button" role="switch" aria-checked={a.enabled} aria-label="Espace client ouvert" className={`swo ${a.enabled ? 'on' : ''}`} disabled={busy} onClick={() => run('', 'PUT', { enabled: !a.enabled }, a.enabled ? 'Espace client coupé' : 'Espace client réactivé')}><i /></button>}</header>
      {err ? <p className="err">{err}</p> : !v ? <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture…</p>
        : !a ? <div className="inf-body"><button className="btn pri" disabled={busy} onClick={() => run('', 'POST', {}, 'Espace client créé')}>Créer le lien du client</button></div>
        : <div className={`inf-body ${a.enabled ? '' : 'off'}`}>
          <p className="inf-st"><span className={`dot ${tone}`} />{label}</p>
          <div className="inf-link"><code className="mono" title={a.url}>{a.url}</code>
            <button className={`btn sm2 ${copied ? 'ok2' : ''}`} onClick={() => { navigator.clipboard.writeText(a.url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }, () => say('Copie refusée par le navigateur')); }}>{copied ? <><Check size={14} />Copié</> : <><Copy size={14} />Copier le lien</>}</button>
            <span><button className="btn sm2" aria-expanded={ask} onClick={() => setAsk(!ask)}><RefreshCw size={14} />Nouveau lien</button>
              {ask && <Pop width={340}><div className="inf-ask"><b>Remplacer le lien ?</b><p>L’ancien lien, le mot de passe et la double authentification du client ne marcheront plus.</p>
                <div><button className="btn sm2" onClick={() => setAsk(false)}>Annuler</button><button className="btn pri sm2" disabled={busy} onClick={() => { setAsk(false); run('/link', 'POST', {}, 'Nouveau lien créé'); }}>Remplacer</button></div></div></Pop>}</span></div>
          <div className="inf-cols">
            {PERMS.map(([g, items]) => <div key={g} role="group" aria-label={g}><h3 aria-level={2}>{g}</h3>
              {items.map(([k, l, I, help]) => <div key={k} className="vor"><span className="inf-pl"><I size={16} />{l}{help && <Q t={help} />}</span>
                <button type="button" role="switch" aria-checked={a.perms[k]} aria-label={l} className={`swo ${a.perms[k] ? 'on' : ''}`} disabled={busy} onClick={() => run('', 'PUT', { perms: { ...a.perms, [k]: !a.perms[k] } }, 'Permissions enregistrées')}><i /></button></div>)}</div>)}
            <form onSubmit={(e) => { e.preventDefault(); run('', 'PUT', { contactPhone: phone, contactEmail: email }, 'Contact enregistré'); }}><h3 aria-level={2}>Son contact pour le reste</h3>
              <label className="fl"><span>Téléphone</span><input className="in" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
              <label className="fl"><span>E-mail</span><input className="in" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
              {dirty && <button className="btn pri sm2" disabled={busy}>Enregistrer</button>}
              {v.closures.length > 0 && <div className="inf-cls"><h3 aria-level={2}>Fermetures prévues par le client</h3>
                {v.closures.map((c) => <div key={c.id} className="vor"><span><b>{c.label}</b><small>{c.fromDay === c.toDay ? day(c.fromDay) : `${day(c.fromDay)} au ${day(c.toDay)}`}</small></span>
                  <button type="button" className="ico" aria-label={`Supprimer ${c.label}`} disabled={busy} onClick={() => run(`/closures/${c.id}`, 'DELETE', undefined, 'Fermeture supprimée')}><Trash2 size={16} /></button></div>)}</div>}</form>
          </div>
        </div>}
    </section>
  );
}
