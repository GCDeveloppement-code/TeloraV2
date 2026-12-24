'use client';
import { useEffect, useState } from 'react';
import { reloadStale } from '@/lib/perimee';

// Écran affiché quand une page plante. Le détail reste visible, pour pouvoir le transmettre.
export function Panne({ error }: { error: Error & { digest?: string } }) {
  const [show, setShow] = useState(false);
  useEffect(() => { if (!reloadStale(error)) setShow(true); }, [error]);
  if (!show) return null;
  return (
    <main role="alert" style={{ maxWidth: 560, margin: '0 auto', padding: '18vh 24px 24px', lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 24, margin: '0 0 8px' }}>Cette page a rencontré un problème</h1>
      <p style={{ margin: '0 0 18px' }}>Recharge-la pour continuer. Si le problème revient, transmets le détail ci-dessous.</p>
      <button className="btn pri" style={{ minHeight: 44, padding: '0 18px' }} onClick={() => location.reload()}>Recharger la page</button>
      <pre style={{ marginTop: 22, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 13 }}>{error?.message || String(error)}{error?.digest ? ` (${error.digest})` : ''}</pre>
    </main>
  );
}
