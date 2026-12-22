import { AppRoot } from '@/components/AppRoot';
import { SessionProvider } from '@/components/Shell';

// Mise en page commune à l'accueil, aux fiches clients et aux comptes. Elle reste
// montée d'un écran à l'autre : thème, session et données déjà lues sont gardés,
// la navigation se fait sans recharger la page.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppRoot extra="sc-all br-gc">
      <SessionProvider>{children}</SessionProvider>
    </AppRoot>
  );
}
