'use client';
import { Suspense, useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Building2, ChevronRight, Eye, Loader2, Pencil, Plus, Radio, Search, SlidersHorizontal, Users } from '@/components/icons';
import { Sheet } from '@/components/Sheet';
import { prefetch, useApi } from '@/lib/cache';
import { Toast, useTheme } from '@/components/AppRoot';
import { useMe, type Partner } from '@/components/Shell';
import { CmdButton, CmdPalette, useCmdK, type CmdItem } from '@/components/CmdPalette';
import { UserBlock } from '@/components/RailParts';
import { Lockup } from '@/components/Brand';
import { adminCmd } from '@/components/admin/AdminSide';
import { ClientForm, PartnerForm } from '@/components/directory/forms';

interface ClientRow { id: string; name: string; city: string; partner: { id: string; name: string; color: string }; total: number; reg: number; off: number; fail: number; wazoOk: boolean; mainNumber: string | null }

function Espace() {
  const me = useMe();
  const { pview, setPview } = useTheme();
  const params = useSearchParams();
  // Le partenaire choisi vit dans l'adresse (?p=) : la fiche client y ramène,
  // et il est connu dès le premier rendu (pas d'éclair « Tous les clients »).
  const scope = params.get('p');
  const setScope = useCallback((id: string | null) => { window.history.replaceState(null, '', id ? `/?p=${encodeURIComponent(id)}` : '/'); }, []);
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [form, setForm] = useState<null | 'partner' | 'editPartner' | 'client'>(null);
  const [toast, setToast] = useState('');
  const router = useRouter();
  const [pal, setPal] = useState(false);
  const openPal = useCallback(() => setPal(true), []);
  useCmdK(openPal);
  const say = (t: string) => { setToast(t); setTimeout(() => setToast(''), 3200); };
  const { data: partners = [], reload: loadPartners } = useApi<Partner[]>(me ? '/partners' : null);
  const { data: clients, error: err } = useApi<ClientRow[]>(me ? '/clients' : null, { every: 15000 });
  // Survol ou focus d'un client : sa fiche est lue d'avance, elle s'ouvre déjà remplie.
  const warm = (id: string) => { router.prefetch(`/clients/${id}`); prefetch(`/clients/${id}`); prefetch(`/clients/${id}/config`); prefetch(`/clients/${id}/postes`); };

  const scoped = useMemo(() => (clients ?? []).filter((c) => !scope || c.partner.id === scope), [clients, scope]);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return scoped.filter((c) => !n || `${c.name} ${c.city} ${c.partner.name} ${(c.mainNumber ?? '').replace(/\s/g, '')}`.toLowerCase().includes(n.replace(/\s/g, n.match(/^\d/) ? '' : ' ')))
      .sort((a, b) => b.off * 2 + b.fail - (a.off * 2 + a.fail));
  }, [scoped, q]);
  const alerts = scoped.filter((c) => c.off + c.fail > 0 || !c.wazoOk);
  const reg = scoped.reduce((s, c) => s + c.reg, 0);

  if (!me) return null;
  const sp = partners.find((p) => p.id === scope);
  const total = partners.reduce((s, p) => s + p._count.clients, 0);
  const gc = me.kind === 'GC';
  const palItems: CmdItem[] = [
    ...(clients ?? []).map((c) => ({ kind: 'Client', t: c.name, s: `${c.partner.name}, ${c.city}${c.mainNumber ? ` · ${c.mainNumber}` : ''}`, go: () => router.push(`/clients/${c.id}`) })),
    ...partners.map((p) => ({ kind: 'Partenaire', t: p.name, s: `${p._count.clients} clients`, go: () => setScope(p.id) })),
    { kind: 'Page', t: 'Parc', s: 'Postes en panne chez tous les clients', go: () => router.push('/parc') },
    { kind: 'Page', t: 'Affichage', s: 'Design, icônes, lecture', go: () => router.push('/affichage') },
    ...(gc ? adminCmd((h) => router.push(h)) : []),
  ];
  return (
    <div className="sh scr" style={sp ? ({ ['--acc' as any]: sp.color } as React.CSSProperties) : undefined}>
      <aside className="side">
        <div className="sbl"><Lockup /></div>
        <CmdButton onClick={openPal} />
        <div className="sw"><h3>Espace</h3>
          {me.kind === 'GC' && <button className={`sp ${!scope ? 'on' : ''}`} onClick={() => setScope(null)}><span className="mg gc">GC</span>GC Développement<span className="n">{total}</span></button>}
          {partners.map((p) => (
            <button key={p.id} className={`sp ${scope === p.id ? 'on' : ''}`} onClick={() => setScope(scope === p.id ? null : p.id)}>
              <span className="mg" style={{ background: p.color }}>{p.name.charAt(0)}</span>{p.name}<span className="n">{p._count.clients}</span>
            </button>))}
          {gc && <button className="sp addp" onClick={() => setForm('partner')}><Plus size={16} />Nouveau partenaire</button>}
        </div>
        <button className="pvt" onClick={() => setPview(!pview)}><Eye size={16} /><span>Voir comme le partenaire</span><span className="sw2" /></button>
        <div className="sw"><Link href="/parc" className="sp"><Radio size={16} />Parc</Link>{gc && <><Link href="/admin" className="sp"><SlidersHorizontal size={16} />Admin</Link><Link href="/comptes" className="sp"><Users size={16} />Comptes</Link></>}</div>
        <span style={{ flex: 1 }} />
        <UserBlock me={me} />
      </aside>
      <main className="main" id="contenu" tabIndex={-1}>
        <div className="hdr"><div className="hrow">
          <div><h1>{sp?.name ?? 'Tous les clients'}</h1><p>{clients ? <><span className="num">{scoped.length}</span> client{scoped.length > 1 ? 's' : ''} · <span className="num">{alerts.length}</span> à traiter · <span className="num">{reg}</span> postes enregistrés</> : 'Chargement…'}</p></div>
          {gc && sp && <button className="btn sm2" onClick={() => setForm('editPartner')}><Pencil size={14} />Modifier</button>}
          <label className="srch"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client, ville, partenaire, numéro" aria-label="Rechercher" /></label>
        </div></div>
        {pview && <div className="banner"><Eye size={16} />Vue partenaire : informations internes masquées</div>}
        <div className="body">
          <section className="blk">
            <div className="acth"><h2>Clients</h2>{gc && partners.length > 0 && <button className="btn pri" onClick={() => setForm('client')}><Plus size={16} />Nouveau client</button>}</div>
            {form === 'partner' && <Sheet title="Nouveau partenaire" onClose={() => setForm(null)}><PartnerForm onCancel={() => setForm(null)} onDone={(id, m) => { setForm(null); say(m); loadPartners(); setScope(id); }} /></Sheet>}
            {form === 'editPartner' && sp && <Sheet title="Modifier le partenaire" onClose={() => setForm(null)}><PartnerForm key={sp.id} initial={{ id: sp.id, name: sp.name, color: sp.color, synapseId: sp.synapseId ?? '' }} onCancel={() => setForm(null)} onDone={(_, m) => { setForm(null); say(m); loadPartners(); }} /></Sheet>}
            {form === 'client' && <Sheet title="Nouveau client" onClose={() => setForm(null)}><ClientForm partners={sp ? [sp] : partners} onCancel={() => setForm(null)} onDone={(id, m) => { say(m); router.push(`/clients/${id}`); }} /></Sheet>}
            {err && <p className="err">{err}</p>}
            {!clients && !err && <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture de Wazo…</p>}
            {clients && scoped.length === 0 && (
              <div className="empty2"><Building2 size={22} />
                <b>{partners.length === 0 ? 'Aucun partenaire pour l’instant' : sp ? `Aucun client chez ${sp.name}` : 'Aucun client pour l’instant'}</b>
                {gc && <button className="btn pri" onClick={() => setForm(partners.length === 0 ? 'partner' : 'client')}><Plus size={16} />{partners.length === 0 ? 'Ajouter un partenaire' : 'Créer un client'}</button>}
              </div>)}
            {clients && scoped.length > 0 && list.length === 0 && <p className="mute">Aucun client ne correspond à « {q} ».</p>}
            <div className="stg">{list.map((c) => (
              <Link key={c.id} href={`/clients/${c.id}`} className="crow" onMouseEnter={() => warm(c.id)} onFocus={() => warm(c.id)}>
                <span><b>{c.name}</b><small>{c.city} · {c.partner.name}</small></span>
                <span className="num mute">{c.reg} / {c.total} postes</span>
                <span className="st" style={{ fontSize: 12.5 }}><span className={`dot ${!c.wazoOk ? 'fail' : c.off ? 'off' : c.fail ? 'fail' : 'ok'}`} />{!c.wazoOk ? 'Wazo injoignable' : c.off ? `${c.off} poste${c.off > 1 ? 's' : ''} hors ligne` : c.fail ? `${c.fail} à provisionner` : 'Tout est enregistré'}</span>
                <span className="chv"><ChevronRight size={16} /></span>
              </Link>))}</div>
          </section>
          <section className="blk"><div className="acth"><h2>À traiter</h2><Link href="/parc" className="btn sm2"><Radio size={14} />Voir par poste</Link></div>
            {clients && alerts.length === 0 && <p className="mute">Rien à traiter, tout est enregistré.</p>}
            <div className="stg">{alerts.map((c) => (
              <Link key={c.id} href={`/clients/${c.id}`} className="al" onMouseEnter={() => warm(c.id)} onFocus={() => warm(c.id)} style={{ color: 'inherit', textDecoration: 'none' }}>
                <span className={`dot ${c.off ? 'off' : 'fail'}`} />
                <span><b>{c.name}</b><small>{!c.wazoOk ? 'Wazo injoignable' : [c.off && `${c.off} poste${c.off > 1 ? 's' : ''} hors ligne`, c.fail && `${c.fail} à provisionner`].filter(Boolean).join(' · ')}</small></span>
              </Link>))}</div>
          </section>
        </div>
      </main>
      <CmdPalette open={pal} onClose={() => setPal(false)} items={palItems} />
      <Toast text={toast} />
    </div>
  );
}

export default function Page() { return <Suspense fallback={null}><Espace /></Suspense>; }
