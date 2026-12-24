'use client';
// Espace du client final : son lien (jeton après le #, jamais envoyé au serveur web ni gardé
// dans les journaux), son mot de passe et son code, puis son tableau de bord.
import { useCallback, useEffect, useState } from 'react';
import { AppRoot } from '@/components/AppRoot';
import { useDisplay } from '@/components/DisplayProvider';
import { Loader2 } from '@/components/icons';
import { api } from '@/lib/api';
import { DISPLAY_COOKIE } from '@/lib/display';
import { Entry, type Partner } from '@/components/portal/Entry';
import { Cockpit } from '@/components/portal/Cockpit';
import type { HomeData } from '@/components/portal/parts';
import { Shell } from '@/components/portal/Shell';
import '@/components/portal/portal.css';

type Check = { partner: Partner; first: boolean; connected: boolean };
const NO_LINK = 'Ouvrez le lien complet que votre prestataire téléphonique vous a donné.';
const DEAD = 'Ce lien n’est plus valable. Demandez-en un nouveau à votre prestataire téléphonique.';

function Espace() {
  const { set } = useDisplay();
  const [token, setToken] = useState('');
  const [check, setCheck] = useState<Check | null>(null);
  const [home, setHome] = useState<HomeData | null>(null);
  const [bad, setBad] = useState('');

  // Première visite : clair ou sombre comme l'appareil.
  useEffect(() => { if (!document.cookie.includes(`${DISPLAY_COOKIE}=`)) set({ mode: 'auto' }); }, [set]);

  const open = useCallback(async () => {
    const t = window.location.hash.slice(1);
    setBad(''); setHome(null); setCheck(null); setToken(t);
    try {
      if (!t) { setHome(await api<HomeData>('/portal')); return; }
      if (!/^[A-Za-z0-9_-]{43}$/.test(t)) { setBad(NO_LINK); return; }
      const c = await api<Check>('/portal/check', { method: 'POST', body: { token: t } });
      if (c.connected) setHome(await api<HomeData>('/portal')); else setCheck(c);
    } catch (e: any) {
      setBad(e.status === 401 ? NO_LINK : e.status === 404 ? DEAD : e.status === 429 ? 'Trop de tentatives. Réessayez dans une minute.' : 'La page ne répond pas. Réessayez dans quelques minutes.');
    }
  }, []);
  useEffect(() => { open(); window.addEventListener('hashchange', open); return () => window.removeEventListener('hashchange', open); }, [open]);

  if (home) return <Cockpit first={home} onOut={open} />;
  if (check) return <Entry partner={check.partner} first={check.first} token={token} onIn={open} />;
  return <Shell><section className="ovp esp-in">{bad ? <><h1>Votre téléphonie</h1><p role="alert">{bad}</p></> : <p className="esp-load"><span className="spin"><Loader2 size={18} /></span>Ouverture…</p>}</section></Shell>;
}

export default function Page() { return <AppRoot extra="esp-app"><Espace /></AppRoot>; }
