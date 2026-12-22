'use client';
// Page Affichage : chacun choisit son design, ses icônes et ses aides à la lecture.
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Undo2 } from '@/components/icons';
import { Looks, Reading } from '@/components/Affichage';
import { Lockup } from '@/components/Brand';
import { CmdButton, CmdPalette, useCmdK, type CmdItem } from '@/components/CmdPalette';
import { useDisplay } from '@/components/DisplayProvider';
import { UserBlock } from '@/components/RailParts';
import { useMe } from '@/components/Shell';
import { adminCmd } from '@/components/admin/AdminSide';
import { useApi } from '@/lib/cache';
import type { Display } from '@/lib/display';

export default function Page() {
  const me = useMe();
  const { reset, set, err } = useDisplay();
  const router = useRouter();
  const [pal, setPal] = useState(false);
  const [old, setOld] = useState<Display | null>(null);
  const openPal = useCallback(() => setPal(true), []);
  useCmdK(openPal);
  const { data: cls } = useApi<{ id: string; name: string; city: string; partner: { name: string } }[]>(pal ? '/clients' : null, { fresh: 60000 });
  if (!me) return null;
  const items: CmdItem[] = [
    { kind: 'Page', t: 'Tous les clients', go: () => router.push('/') },
    ...(me.kind === 'GC' ? adminCmd((h) => router.push(h)) : []),
    ...(cls ?? []).map((c) => ({ kind: 'Client', t: c.name, s: `${c.partner.name}, ${c.city}`, go: () => router.push(`/clients/${c.id}`) })),
  ];
  const back = () => (window.history.length > 1 ? router.back() : router.push('/'));
  return (
    <div className="sh scr">
      <aside className="side">
        <Link href="/" className="sbl" aria-label="Accueil Telora"><Lockup /></Link>
        <CmdButton onClick={openPal} />
        <button type="button" className="sp" onClick={back}><ArrowLeft size={16} />Retour</button>
        <span style={{ flex: 1 }} />
        <UserBlock me={me} />
      </aside>
      <main className="main" id="contenu" tabIndex={-1}>
        <div className="hdr"><div className="hrow">
          <div><h1>Affichage</h1><p>{me.name}</p></div>
          <button className="btn sm2" onClick={() => setOld(reset())}><Undo2 size={14} />Tout remettre comme au départ</button>
        </div></div>
        <div className="body"><div className="ubody">
          {err && <p className="err" role="alert">Affichage non enregistré sur ton compte : {err}</p>}
          <Looks /><Reading />
        </div></div>
      </main>
      <CmdPalette open={pal} onClose={() => setPal(false)} items={items} />
      {old && <div className="toast ta" role="status">Affichage remis comme au départ<button type="button" className="lnk" onClick={() => { set(old); setOld(null); }}>Annuler</button><button type="button" className="lnk" onClick={() => setOld(null)}>Fermer</button></div>}
    </div>
  );
}
