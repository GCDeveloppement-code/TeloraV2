'use client';
// Invitation : la personne choisit son mot de passe avec le lien reçu, puis
// active sa double authentification. Le jeton est après le # : il n'est jamais
// envoyé au serveur web ni gardé dans les journaux, seulement à l'API.
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Eye, EyeOff, Loader2 } from '@/components/icons';
import { api } from '@/lib/api';
import { AppRoot } from '@/components/AppRoot';
import { ReadingButton } from '@/components/Affichage';
import { AnimatedSymbol, WazoPill, Wordmark } from '@/components/Brand';

function score(p: string) { let s = 0; if (p.length >= 12) s++; if (p.length >= 16) s++; if (/[A-Z]/.test(p) && /[a-z]/.test(p)) s++; if (/\d/.test(p)) s++; if (/[^A-Za-z0-9]/.test(p)) s++; return Math.min(4, s); }
const LV = ['Trop court', 'Faible', 'Correct', 'Bon', 'Très bon'];

export default function Invitation() {
  const router = useRouter();
  const [token, setToken] = useState('');
  const [who, setWho] = useState<{ name: string; email: string } | null>(null);
  const [bad, setBad] = useState('');
  const [pwd, setPwd] = useState('');
  const [pwd2, setPwd2] = useState('');
  const [show, setShow] = useState(false);
  const [state, setState] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');
  const [err, setErr] = useState('');

  useEffect(() => {
    const t = window.location.hash.slice(1);
    // On retire le jeton de la barre d'adresse : il ne reste ni dans l'historique ni dans une capture.
    window.history.replaceState(null, '', '/invitation');
    setToken(t);
    if (!/^[A-Za-z0-9_-]{43}$/.test(t)) { setBad('Ce lien n’est pas complet. Copie-le en entier depuis le message reçu.'); return; }
    api<{ name: string; email: string }>('/auth/invitation/check', { method: 'POST', body: { token: t } }).then(setWho).catch((e) => setBad(e.status === 429 ? 'Trop de tentatives, réessaie dans une minute.' : 'Ce lien n’est plus valable : il a déjà servi ou il a expiré. Demande un nouveau lien à GC.'));
  }, []);

  const sc = score(pwd);
  const mismatch = pwd2.length > 0 && pwd !== pwd2;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (state === 'loading' || pwd.length < 12 || pwd !== pwd2) return;
    setState('loading'); setErr('');
    try {
      await api('/auth/invitation/accept', { method: 'POST', body: { token, password: pwd } });
      setState('ok'); setTimeout(() => router.replace('/login?step=setup'), 700);
    } catch (e: any) { setErr(e.message); setState('error'); }
  }

  return (
    <AppRoot extra="sc-all br-gc">
      <div className="lg scr">
        <div className="brandp">
          <div className="phx-gc"><AnimatedSymbol /></div>
          <div className="phx-top"><Wordmark className="phw big" /></div>
          <div><h1>Bienvenue<br />sur Telora</h1></div>
        </div>
        <main className="lr" id="contenu" tabIndex={-1}>
          {bad ? (<><h2>Lien d’accès</h2><p className="hint err" role="alert">{bad}</p></>) : !who ? (
            <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={18} /></span>Vérification du lien…</p>
          ) : (<>
            <h2>Bonjour {who.name.split(' ')[0]}</h2>
            <form className={`lf ${state === 'error' ? 'shake-a' : ''}`} onSubmit={submit}>
              <label className="fl"><span>Adresse e-mail</span><input className="in" value={who.email} readOnly autoComplete="username" /></label>
              <label className="fl"><span>Mot de passe (12 caractères au moins)</span><span className="pw">
                <input className="in" type={show ? 'text' : 'password'} autoComplete="new-password" autoFocus value={pwd} onChange={(e) => { setPwd(e.target.value); setErr(''); setState('idle'); }} />
                <button type="button" className="eye" onClick={() => setShow(!show)} aria-label="Afficher ou masquer le mot de passe">{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></span></label>
              <div className={`pwm s${pwd ? sc : 0}`} aria-live="polite"><span className="pwb"><i /><i /><i /><i /></span><small>{pwd ? (pwd.length < 12 ? `Encore ${12 - pwd.length} caractère${12 - pwd.length > 1 ? 's' : ''}` : LV[sc]) : ''}</small></div>
              <label className="fl"><span>Confirmation</span><input className="in" type={show ? 'text' : 'password'} autoComplete="new-password" value={pwd2} onChange={(e) => setPwd2(e.target.value)} /></label>
              {mismatch && <p className="hint err">Les deux mots de passe sont différents.</p>}
              {err && <p className="hint err" role="alert">{err}</p>}
              <button type="submit" className={`go a-${state}`} disabled={state === 'loading' || state === 'ok' || pwd.length < 12 || pwd !== pwd2}>
                {state === 'loading' ? <><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={18} /></span><span>Enregistrement</span></> : state === 'ok' ? <><span className="okc"><Check size={18} /></span><span>C’est noté</span></> : <span>Continuer</span>}
              </button>
            </form>
          </>)}
          <ReadingButton />
          <WazoPill />
        </main>
      </div>
    </AppRoot>
  );
}
