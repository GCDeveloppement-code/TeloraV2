import type { Metadata } from 'next';
import './telora.css';
import './extra.css';
import './schemas.css';
import './rangement.css';
import './ergonomie.css';
import './refonte.css';
import './coque.css';

export const metadata: Metadata = { title: 'Telora', description: 'Téléphonie Wazo opérée par GC Développement', robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500;600&family=Mona+Sans:wdth,wght@100..125,500..800&display=swap" />
      </head>
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
