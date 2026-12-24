'use client';
// Colonne commune à la page Admin et aux comptes (équipes GC seulement).
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Activity, BarChart3, Bell, Building2, Cable, Hash, Layers, Link2, MonitorSmartphone, PhoneForwarded, Radio, RefreshCw, ScrollText, Server, ShieldCheck, UserPlus, Users } from '@/components/icons';
import { useApi } from '@/lib/cache';
import { CmdButton, type CmdItem } from '@/components/CmdPalette';
import { UserBlock } from '@/components/RailParts';
import type { Me } from '@/components/Shell';
import { Lockup } from '@/components/Brand';
import './admin.css';

export type AdminSec = 'clients' | 'modeles' | 'appels' | 'operateurs' | 'postes' | 'codes' | 'serveur' | 'maj' | 'alertes' | 'securite' | 'liaisons' | 'charge' | 'etat' | 'journal';
export const ADMIN_NAV: { l: string; items: { k: AdminSec; l: string; i: React.ComponentType<{ size?: number }> }[] }[] = [
  { l: 'Téléphonie', items: [
    { k: 'clients', l: 'Nouveaux clients', i: UserPlus }, { k: 'modeles', l: 'Modèles', i: Layers }, { k: 'appels', l: 'Appels', i: PhoneForwarded }, { k: 'operateurs', l: 'Opérateurs', i: Cable }, { k: 'postes', l: 'Postes', i: MonitorSmartphone },
    { k: 'codes', l: 'Codes de service', i: Hash }, { k: 'serveur', l: 'Serveur téléphonique', i: Server }, { k: 'maj', l: 'Mise à jour Wazo', i: RefreshCw }] },
  { l: 'Telora', items: [
    { k: 'charge', l: 'Charge du serveur', i: BarChart3 },
    { k: 'alertes', l: 'Alertes', i: Bell }, { k: 'securite', l: 'Sécurité', i: ShieldCheck }, { k: 'liaisons', l: 'Liaisons', i: Link2 }, { k: 'etat', l: 'État', i: Activity }, { k: 'journal', l: 'Journal', i: ScrollText }] },
];
export const ADMIN_ITEMS = ADMIN_NAV.flatMap((g) => g.items);
export const adminCmd = (go: (href: string) => void): CmdItem[] => [
  ...ADMIN_ITEMS.map((x) => ({ kind: 'Admin', t: x.l, go: () => go(`/admin?s=${x.k}`) })), { kind: 'Admin', t: 'Comptes', s: 'Accès GC et partenaires', go: () => go('/comptes') }];

export function AdminSide({ me, cur, onPal, mod, leave }: { me: Me; cur: AdminSec | 'comptes'; onPal: () => void; mod?: Set<string>; leave?: () => Promise<boolean> }) {
  const router = useRouter();
  // Changements en attente : la question est posée avant de suivre le lien.
  const out = (e: React.MouseEvent<HTMLAnchorElement>) => { if (!mod?.size || !leave || e.ctrlKey || e.metaKey) return; e.preventDefault(); const h = e.currentTarget.getAttribute('href')!; leave().then((ok) => { if (ok) router.push(h); }); };
  const { data: upd } = useApi<{ state: string }>(me.kind === 'GC' ? '/admin/update' : null, { fresh: 600000 });
  return (
    <aside className="side ads">
      <div className="sbl"><Lockup /></div>
      <CmdButton onClick={onPal} />
      <Link href="/" className="sp" onClick={out}><Building2 size={16} />Clients</Link>
      <Link href="/parc" className="sp" onClick={out}><Radio size={16} />Parc</Link>
      {ADMIN_NAV.map((g, n) => (
        <nav key={g.l} className="sw" aria-label={g.l}><h3 aria-level={2}>{g.l}</h3>
          {g.items.map((x) => <Link key={x.k} href={`/admin?s=${x.k}`} className={`sp ${cur === x.k ? 'on' : ''}`} aria-current={cur === x.k ? 'page' : undefined}><x.i size={16} />{x.l}{mod?.has(x.k) && <span className="dot off adm-mod" title="Changements à enregistrer" />}{x.k === 'maj' && upd?.state === 'retard' && <span className="dot warn adm-mod" role="img" aria-label="Nouvelle version" title="Nouvelle version" />}</Link>)}
          {n === 1 && <Link href="/comptes" className={`sp ${cur === 'comptes' ? 'on' : ''}`} onClick={out}><Users size={16} />Comptes</Link>}
        </nav>))}
      <span style={{ flex: 1 }} />
      <UserBlock me={me} />
    </aside>);
}
