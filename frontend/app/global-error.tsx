'use client';
import { Panne } from '@/components/Panne';

// Dernier recours, quand la mise en page elle-même a planté : ni thème ni styles à ce niveau.
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return <html lang="fr"><body style={{ margin: 0, background: '#0b0308', color: '#f1eaee', fontFamily: 'system-ui, sans-serif' }}><Panne error={error} /></body></html>;
}
