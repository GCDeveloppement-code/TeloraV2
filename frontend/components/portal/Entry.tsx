'use client';
// Connexion à l'espace client. Première visite : mot de passe à choisir, puis QR code.
import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Loader2 } from '@/components/icons';
import { api } from '@/lib/api';
import { Shell } from './Shell';

export type Partner = { name: string; color: string };
type Step = 'choose' | 'login' | 'setup' | 'code';
const TITLE: Record<Step, string> = { choose: 'Choisissez votre mot de passe', login: 'Votre téléphonie', setup: 'Activez la double authentification', code: 'Code de sécurité' };

export function Entry({ partner, first, token, onIn }: { partner: Partner; first: boolean; token: string; onIn: () => void }) {
  const [step, setStep] = useState<Step>(first ? 'choose' : 'login');
  const [pwd, setPwd] = useState(''), [again, setAgain] = useState(''), [show, setShow] = useState(false);
  const [qr, setQr] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const title = useRef<HTMLHeadingElement>(null), was = useRef(step);

  const fail = (e: any) => {
    if (e.status === 401 && (step === 'code' || step === 'setup')) { setStep('login'); setQr(null); setErr('Votre session a expiré. Saisissez de nouveau votre mot de passe.'); return; }
    setErr(e.status === 429 ? 'Trop de tentatives. Réessayez dans une minute.' : e.status === 404 ? 'Ce lien n’est plus valable. Demandez-en un nouveau à votre prestataire téléphonique.' : e.message);
  };
  // À chaque étape, un lecteur d'écran repart du titre.
  useEffect(() => { if (was.current !== step) { was.current = step; title.current?.focus(); } }, [step]);
  useEffect(() => { if (step === 'setup' && !qr) api('/portal/totp/setup', { method: 'POST', body: {} }).then(setQr).catch(fail); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (busy) return;
    if (step === 'choose' && pwd.length < 12) { setErr('Le mot de passe doit faire au moins 12 caractères.'); return; }
    if (step === 'choose' && pwd !== again) { setErr('Les deux mots de passe sont différents.'); return; }
    setBusy(true); setErr('');
    try {
      if (step === 'choose' || step === 'login') {
        const r = await api<{ next: 'setup' | 'code' }>(step === 'choose' ? '/portal/password' : '/portal/login', { method: 'POST', body: { token, password: pwd } });
        setPwd(''); setAgain(''); setShow(false); setStep(r.next);
      } else { await api('/portal/totp/verify', { method: 'POST', body: { code } }); onIn(); return; }
    } catch (x: any) { setCode(''); fail(x); }
    setBusy(false);
  }
  const field = (label: string, v: string, set: (s: string) => void, auto: string) => (
    <label className="esp-f"><span>{label}</span><input className="in" type={show ? 'text' : 'password'} required maxLength={200} autoComplete={auto} value={v} aria-describedby={err ? 'esp-err' : undefined} onChange={(e) => set(e.target.value)} /></label>);

  return (
    <Shell partner={partner}>
      <section className="ovp esp-in">
        <h1 ref={title} tabIndex={-1}>{TITLE[step]}</h1>
        <form onSubmit={submit}>
          {(step === 'choose' || step === 'login') && <>
            {field(step === 'choose' ? 'Mot de passe (12 caractères au moins)' : 'Mot de passe', pwd, setPwd, step === 'choose' ? 'new-password' : 'current-password')}
            {step === 'choose' && field('Le même, une seconde fois', again, setAgain, 'new-password')}
            <button type="button" className="btn sm2" aria-pressed={show} onClick={() => setShow(!show)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}{show ? 'Masquer' : 'Afficher'}</button>
          </>}
          {step === 'setup' && (qr ? <>
            <p>Scannez ce QR code avec une application comme Google Authenticator ou Microsoft Authenticator, puis saisissez le code affiché.</p>
            <img className="esp-qr" src={qr.qr} alt="QR code à scanner avec l’application" width={200} height={200} />
            <p className="esp-sec">Ou saisissez cette clé dans l’application : <code>{qr.secret.match(/.{1,4}/g)!.join(' ')}</code></p></>
            : !err && <p className="esp-load"><span className="spin"><Loader2 size={18} /></span>Préparation…</p>)}
          {step === 'code' && <p>Ouvrez votre application d’authentification.</p>}
          {(step === 'code' || (step === 'setup' && qr)) &&
            <label className="esp-f"><span>Code à 6 chiffres</span><input className="in esp-code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} aria-describedby={err ? 'esp-err' : undefined} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></label>}
          {err && <p id="esp-err" className="esp-err" role="alert">{err}</p>}
          <button className="btn pri" disabled={busy || (step === 'setup' && !qr)}>{busy ? 'Vérification…' : step === 'code' ? 'Se connecter' : step === 'login' ? 'Continuer' : step === 'choose' ? 'Continuer' : 'Activer'}</button>
        </form>
      </section>
    </Shell>
  );
}
