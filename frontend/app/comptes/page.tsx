'use client';
// Comptes Telora (équipes GC seulement) : ajouter un compte GC ou partenaire,
// renvoyer un lien d'accès, désactiver. Chaque action est tracée côté serveur.
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Building2, Check, Copy, KeyRound, Loader2, LogOut, Plus, Search, ShieldCheck, UserPlus, Users, X } from 'lucide-react';
import { api } from '@/lib/api';
import { AppRoot, ThemeToggle, Toast } from '@/components/AppRoot';
import { hueOf, initials, useLogout, useMe, type Partner } from '@/components/Shell';
import { Lockup } from '@/components/Brand';

interface Account { id: string; name: string; email: string; kind: 'GC' | 'PARTNER'; partner: { id: string; name: string; color: string } | null; active: boolean; mfa: boolean; lastLoginAt: string | null; me: boolean; pending: boolean; expired: boolean }
const when = (d: string | null) => (d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'jamais');

function Comptes() {
  const me = useMe();
  const logout = useLogout();
  const [rows, setRows] = useState<Account[] | null>(null);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [form, setForm] = useState<{ name: string; email: string; kind: 'GC' | 'PARTNER'; partnerId: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [link, setLink] = useState<{ who: string; url: string; until: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState('');
  const say = (t: string) => { setToast(t); setTimeout(() => setToast(''), 3200); };

  const load = useCallback(() => api<Account[]>('/accounts').then(setRows).catch((e) => setErr(e.status === 403 ? 'Cette page est réservée aux équipes GC.' : e.message)), []);
  useEffect(() => { if (!me) return; load(); api<Partner[]>('/partners').then(setPartners).catch(() => null); }, [me, load]);

  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => !n || `${r.name} ${r.email} ${r.partner?.name ?? 'GC'}`.toLowerCase().includes(n));
  }, [rows, q]);

  function showLink(who: string, r: { link: string; expiresAt: string }) {
    setLink({ who, url: r.link, until: when(r.expiresAt) }); setCopied(false);
  }
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!form || busy) return;
    setBusy('new');
    try {
      const r = await api<{ link: string; expiresAt: string }>('/accounts', { method: 'POST', body: { name: form.name, email: form.email, kind: form.kind, partnerId: form.kind === 'PARTNER' ? form.partnerId : undefined } });
      showLink(form.name, r); setForm(null); load();
    } catch (e: any) { say(e.message); }
    setBusy('');
  }
  async function relink(a: Account) {
    if (!a.pending && !window.confirm(`Nouveau lien pour ${a.name} : son mot de passe et sa double authentification seront réinitialisés, et il sera déconnecté. Continuer ?`)) return;
    setBusy(a.id);
    try { showLink(a.name, await api(`/accounts/${a.id}/link`, { method: 'POST', body: {} })); load(); } catch (e: any) { say(e.message); }
    setBusy('');
  }
  async function toggle(a: Account) {
    setBusy(a.id);
    try { await api(`/accounts/${a.id}/active`, { method: 'PUT', body: { active: !a.active } }); say(a.active ? `${a.name} désactivé et déconnecté` : `${a.name} réactivé`); load(); } catch (e: any) { say(e.message); }
    setBusy('');
  }
  async function copy() {
    if (!link) return;
    await navigator.clipboard.writeText(link.url).catch(() => null);
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  }

  if (!me) return null;
  const okForm = form && form.name.trim().length >= 2 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim()) && (form.kind === 'GC' || form.partnerId);
  return (
    <div className="sh scr">
      <aside className="side">
        <div className="sbl"><Lockup /></div>
        <div className="sw"><h3>Telora</h3>
          <Link href="/" className="sp"><Building2 size={16} />Clients</Link>
          <span className="sp on"><Users size={16} />Comptes<span className="n">{rows?.length ?? ''}</span></span>
        </div>
        <span style={{ flex: 1 }} />
        <button className="sp" onClick={logout}><LogOut size={16} />Se déconnecter</button>
      </aside>
      <main className="main">
        <div className="hdr"><div className="hrow">
          <span className="mg2"><Users size={20} /></span>
          <div><h1>Comptes</h1></div>
          <label className="srch"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, adresse, partenaire" aria-label="Rechercher un compte" /></label>
          <ThemeToggle />
        </div></div>
        <div className="body acb">
          <section className="blk">
            <div className="acth"><h2>Tous les comptes</h2>{!form && me.kind === 'GC' && <button className="btn pri" onClick={() => setForm({ name: '', email: '', kind: 'GC', partnerId: '' })}><UserPlus size={16} />Ajouter un compte</button>}</div>

            {link && (
              <div className="alink" role="status">
                <span className="ni"><KeyRound size={17} /></span>
                <div className="alt2"><b>Lien d’accès pour {link.who}</b><small>Usage unique, expire le {link.until}. Il ne sera plus affiché.</small>
                  <code className="mono">{link.url}</code></div>
                <button className={`btn ${copied ? 'ok2' : 'pri'}`} onClick={copy}>{copied ? <><Check size={15} />Copié</> : <><Copy size={15} />Copier</>}</button>
                <button className="ico" onClick={() => setLink(null)} aria-label="Fermer"><X size={16} /></button>
              </div>)}

            {form && (
              <form className="acf" onSubmit={create}>
                <div className="seg2" role="radiogroup" aria-label="Type de compte">
                  <button type="button" role="radio" aria-checked={form.kind === 'GC'} className={form.kind === 'GC' ? 'on' : ''} onClick={() => setForm({ ...form, kind: 'GC' })}><span className="mg gc">GC</span>Équipe GC<small>Voit tous les clients</small></button>
                  <button type="button" role="radio" aria-checked={form.kind === 'PARTNER'} className={form.kind === 'PARTNER' ? 'on' : ''} onClick={() => setForm({ ...form, kind: 'PARTNER' })}><Building2 size={16} />Partenaire<small>Voit seulement ses clients</small></button>
                </div>
                <label className="fl"><span>Prénom et nom</span><input className="in" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus maxLength={100} placeholder="Dylan Martin" /></label>
                <label className="fl"><span>Adresse e-mail</span><input className="in" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} maxLength={200} placeholder="dylan@exemple.fr" /></label>
                {form.kind === 'PARTNER' && <label className="fl"><span>Partenaire</span><select className="in" value={form.partnerId} onChange={(e) => setForm({ ...form, partnerId: e.target.value })}>
                  <option value="">Choisir le partenaire</option>{partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
                <div className="acfa">
                  <button type="button" className="btn ghost" onClick={() => setForm(null)}>Annuler</button>
                  <button type="submit" className="btn pri" disabled={!okForm || !!busy}>{busy === 'new' ? <Loader2 size={15} className="spin" /> : <Plus size={15} />}Créer et obtenir le lien</button>
                </div>
              </form>)}

            {err && <p className="err">{err}</p>}
            {!rows && !err && <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Chargement…</p>}
            <div className="stg acl">{list.map((a) => (
              <div key={a.id} className={`acr ${a.active ? '' : 'off'}`}>
                <span className={`av ${hueOf(a.name)}`}>{initials(a.name)}</span>
                <span className="t"><b>{a.name}{a.me && <em> (toi)</em>}</b><small>{a.email}</small></span>
                <span className="who">{a.partner ? <><span className="mg" style={{ background: a.partner.color }}>{a.partner.name.charAt(0)}</span>{a.partner.name}</> : <><span className="mg gc">GC</span>Équipe GC</>}</span>
                <span className="stt">{!a.active ? <span className="pill bad">Désactivé</span> : a.pending ? <span className={`pill ${a.expired ? 'bad' : 'warn'}`}>{a.expired ? 'Lien expiré' : 'Invitation envoyée'}</span> : a.mfa ? <span className="pill ok"><ShieldCheck size={13} />Actif</span> : <span className="pill warn">Double authentification à activer</span>}
                  <small>Dernière connexion : {when(a.lastLoginAt)}</small></span>
                <span className="acts">
                  <button className="btn sm2" disabled={busy === a.id || !a.active} onClick={() => relink(a)}><KeyRound size={14} />{a.pending ? 'Nouveau lien' : 'Réinitialiser'}</button>
                  {!a.me && <button className={`btn sm2 ${a.active ? 'ghost' : ''}`} disabled={busy === a.id} onClick={() => toggle(a)}>{a.active ? 'Désactiver' : 'Réactiver'}</button>}
                </span>
              </div>))}</div>
          </section>
        </div>
      </main>
      <Toast text={toast} />
    </div>
  );
}

export default function Page() { return <AppRoot extra="sc-all br-gc"><Comptes /></AppRoot>; }
