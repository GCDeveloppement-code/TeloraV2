import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { DisplayProvider } from '@/components/DisplayProvider';
import { readDisplay } from '@/lib/display';
import './telora.css';
import './extra.css';
import './schemas.css';
import './rangement.css';
import './ergonomie.css';
import './refonte.css';
import './coque.css';
import './designs.css';
import './ambiances.css';
import './affichage.css';
import './ecran-pc.css';

export const metadata: Metadata = { title: 'Telora', description: 'Téléphonie Wazo opérée par GC Développement', robots: { index: false, follow: false } };

// Le cookie est lu ici : même la page de connexion arrive avec l'affichage choisi.
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const initial = readDisplay((n) => jar.get(n)?.value);
  return (
    <html lang="fr">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:wght@400;700&family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500;600&family=Mona+Sans:wdth,wght@100..125,500..800&display=swap" />
      </head>
      <body style={{ margin: 0 }}><DisplayProvider initial={initial}>{children}</DisplayProvider></body>
    </html>
  );
}
