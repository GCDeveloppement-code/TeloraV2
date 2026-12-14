'use client';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Check, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { AppRoot } from '@/components/AppRoot';
import { Embers, LoginIntro, PartnerPills } from '@/components/LoginIntro';

function Login() {
  const router = useRouter();
  const params = useSearchParams();
  const [step, setStep] = useState<'pwd' | 'setup' | 'code'>(params.get('step') === 'code' ? 'code' : params.get('step') === 'setup' ? 'setup' : 'pwd');
  const [email, setEmail] = useState('');
  const [pwd, setPwd] = useState('');
  const [show, setShow] = useState(false);
  const [keep, setKeep] = useState(true);
  const [caps, setCaps] = useState(false);
  const [code, setCode] = useState('');
  const [qr, setQr] = useState<{ qr: string; secret: string } | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');
  const [err, setErr] = useState('');
  const [errN, setErrN] = useState(0);

  useEffect(() => {
    if (step === 'setup' && !qr) api('/auth/totp/setup', { method: 'POST', body: {} }).then(setQr).catch((e) => fail(e.message));
  }, [step, qr]);

  function fail(m: string) { setErr(m); setState('error'); setErrN((n) => n + 1); }

  async function submitPwd(e: React.FormEvent) {
    e.preventDefault();
    if (state === 'loading') return;
    setState('loading'); setErr('');
    try {
      const r = await api<{ next: 'setup' | 'code' }>('/auth/login', { method: 'POST', body: { email, password: pwd } });
      setState('idle'); setPwd(''); setStep(r.next);
    } catch (e: any) { fail(e.status === 429 ? 'Trop de tentatives, réessaie dans une minute.' : e.message); }
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    if (state === 'loading') return;
    setState('loading'); setErr('');
    try {
      await api('/auth/totp/verify', { method: 'POST', body: { code } });
      setState('ok');
      setTimeout(() => router.replace('/'), 650);
    } catch (e: any) { setCode(''); fail(e.status === 401 && e.message === 'Unauthorized' ? 'Session expirée, reconnecte-toi.' : e.message); }
  }

  const shake = state === 'error' ? (errN % 2 ? 'shake-a' : 'shake-b') : '';
  const btn = (label: string) => (
    <button type="submit" className={`go a-${state}`} disabled={state === 'loading' || state === 'ok'}>
      {state === 'loading' && <><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={18} /></span><span>Vérification</span></>}
      {state === 'ok' && <><span className="okc"><Check size={18} /></span><span>Connecté</span></>}
      {(state === 'idle' || state === 'error') && <span>{state === 'error' ? 'Réessayer' : label}</span>}
    </button>
  );

  return (
    <AppRoot extra="sc-all br-gc">
      <div className="lg scr">
        <div className="brandp">
          <Embers />
          <LoginIntro />
          <PartnerPills />
        </div>
        <div className="lr">
          {step === 'pwd' && (<>
            <h2>Connexion</h2>
            <form className={`lf ${shake}`} onSubmit={submitPwd}>
              <label className="fl"><span>Adresse e-mail</span><input className="in" type="email" required autoComplete="username" spellCheck={false} value={email} onChange={(e) => { setEmail(e.target.value); if (state === 'error') setState('idle'); }} /></label>
              <label className="fl"><span>Mot de passe</span><span className="pw">
                <input className="in" type={show ? 'text' : 'password'} required autoComplete="current-password" value={pwd}
                  onChange={(e) => { setPwd(e.target.value); if (state === 'error') setState('idle'); }} onKeyUp={(e) => setCaps(e.getModifierState('CapsLock'))} />
                <button type="button" className="eye" onClick={() => setShow(!show)} aria-label="Afficher ou masquer le mot de passe">{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
              </span></label>
              {caps && <p className="hint warn">Verr. Maj est activé.</p>}
              {err && <p className="hint err" role="alert">{err}</p>}
              <div className="lrow"><label className="chk"><input type="checkbox" checked={keep} onChange={() => setKeep(!keep)} /><span>Rester connecté sur ce poste</span></label>
                <button type="button" className="lnk" onClick={() => setErr('Demande à un administrateur GC de réinitialiser ton accès.')}>Mot de passe oublié</button></div>
              {btn('Se connecter')}
            </form>
          </>)}
          {step !== 'pwd' && (<>
            <h2 style={{ display: 'flex', gap: 10, alignItems: 'center' }}><ShieldCheck size={22} />{step === 'setup' ? 'Active la double authentification' : 'Code de sécurité'}</h2>
            <form className={`lf ${shake}`} onSubmit={submitCode}>
              {step === 'setup' && (qr
                ? <><p className="hint">Scanne ce QR code avec Google Authenticator, Microsoft Authenticator ou 2FAS, puis saisis le code affiché.</p>
                    <img className="qr" src={qr.qr} alt="QR code de double authentification" width={200} height={200} />
                    <p className="hint">Saisie manuelle : <span className="mono">{qr.secret}</span></p></>
                : <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={20} /></span>)}
              {step === 'code' && <p className="hint">Ouvre ton application d’authentification et saisis le code à 6 chiffres.</p>}
              <input className="in code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required autoFocus aria-label="Code à 6 chiffres"
                value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); if (state === 'error') setState('idle'); }} />
              {err && <p className="hint err" role="alert">{err}</p>}
              {btn('Valider')}
            </form>
          </>)}
        </div>
      </div>
    </AppRoot>
  );
}

export default function Page() { return <Suspense><Login /></Suspense>; }
