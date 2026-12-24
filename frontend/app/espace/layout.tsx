import type { Metadata } from 'next';
// Page du client final : le nom de Telora et celui de GC n'y paraissent pas.
export const metadata: Metadata = { title: 'Votre téléphonie', description: 'Gestion de votre téléphonie', robots: { index: false, follow: false } };
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
