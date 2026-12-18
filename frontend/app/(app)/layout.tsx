import { cookies } from 'next/headers';
import { AppRoot } from '@/components/AppRoot';
import { THEME_COOKIE, parseTheme } from '@/lib/theme';
import { SessionProvider } from '@/components/Shell';

// Mise en page commune à l'accueil, aux fiches clients et aux comptes. Elle reste
// montée d'un écran à l'autre : thème, session et données déjà lues sont gardés,
// la navigation se fait sans recharger la page.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const initial = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <AppRoot extra="sc-all br-gc" initial={initial}>
      <SessionProvider>{children}</SessionProvider>
    </AppRoot>
  );
}
