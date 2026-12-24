'use client';
// Admin (équipes GC) : tous les réglages communs à Telora et au serveur Wazo, au même endroit.
// Les changements de toutes les parties s'accumulent, puis partent avec un seul « Enregistrer ».
import { ask } from '@/components/Ask';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronRight, Loader2, Save, Search } from '@/components/icons';
import { api } from '@/lib/api';
import { setData, useApi } from '@/lib/cache';
import { useTitle } from '@/lib/title';
import { Toast, useToast } from '@/components/AppRoot';
import { CmdPalette, useCmdK, type CmdItem } from '@/components/CmdPalette';
import { useMe } from '@/components/Shell';
import { ADMIN_ITEMS, adminCmd, AdminSide, type AdminSec } from '@/components/admin/AdminSide';
import { numErr, same, type Setting, SettingRow } from '@/components/admin/fields';
import { type Code, Codes, type Draft, Journal, Links, Numbering, Operators, PhoneDefaults, type PhoneCat, ServerSettings, type SrvDraft, type SrvSec, StateView, Wait, WeekHours } from '@/components/admin/sections';
import { LoadView } from '@/components/admin/Load';
import { Templates } from '@/components/admin/Templates';
import { WazoUpdate } from '@/components/admin/WazoUpdate';

interface Data { items: Setting[]; numLabels: Record<string, string>; builtin: string[]; usage: Record<string, number>; phones: PhoneCat }
const norm = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const GLOBAL = new Set<AdminSec>(['codes', 'serveur']);

function Admin() {
  const me = useMe(); const router = useRouter(); const raw = useSearchParams().get('s');
  const sec: AdminSec = ADMIN_ITEMS.find((x) => x.k === raw)?.k ?? 'clients';
  const [q, setQ] = useState(''); const [pal, setPal] = useState(false); const openPal = useCallback(() => setPal(true), []); useCmdK(openPal);
  const { data: cls } = useApi<{ id: string; name: string; city: string; partner: { name: string } }[]>(pal ? '/clients' : null, { fresh: 60000 });
  const set = useApi<Data>(me ? '/admin/settings' : null, { fresh: 5000 });
  const cod = useApi<{ codes: Code[] }>(me?.kind === 'GC' && (sec === 'codes' || q) ? '/admin/codes' : null, { fresh: 10000 });
  const srv = useApi<{ sections: SrvSec[] }>(me?.kind === 'GC' && (sec === 'serveur' || q) ? '/admin/server' : null, { fresh: 10000 });
  const [draft, setDraft] = useState<Draft>({}); const [cd, setCd] = useState<Record<string, { code: string; enabled: boolean }>>({}); const [sd, setSd] = useState<SrvDraft>({});
  const [at, setAt] = useState<string | null>(null); const [hit, setHit] = useState<string | null>(null);
  const [code, setCode] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [toast, say] = useToast();
  const items = useMemo(() => set.data?.items ?? [], [set.data]); const by = (k: string) => items.find((s) => s.k === k);

  const nSet = Object.keys(draft).length, nCod = Object.keys(cd).length, nSrv = Object.values(sd).reduce((n, x) => n + Object.keys(x).length, 0); const n = nSet + nCod + nSrv;
  const mod = useMemo(() => new Set<string>([...items.filter((s) => s.k in draft).map((s) => s.sec), ...(nCod ? ['codes'] : []), ...(nSrv ? ['serveur'] : [])]), [items, draft, nCod, nSrv]);
  const needCode = items.some((s) => s.code && s.k in draft);
  const bad = items.some((s) => s.t === 'int' && draft[s.k] !== undefined && draft[s.k] !== null && numErr(draft[s.k], s.min, s.max));
  const leave = async () => !n || ask({ title: 'Quitter sans enregistrer ?', text: `${n} changement${n > 1 ? 's' : ''} non enregistré${n > 1 ? 's' : ''}.`, ok: 'Quitter', no: 'Rester' });
  useEffect(() => { if (!n) return; const f = (e: BeforeUnloadEvent) => { e.preventDefault(); }; window.addEventListener('beforeunload', f); return () => window.removeEventListener('beforeunload', f); }, [n]);
  useEffect(() => { if (!hit || q) return; const t = setTimeout(() => document.querySelector(`[data-k="${CSS.escape(hit)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 120); const u = setTimeout(() => setHit(null), 2600); return () => { clearTimeout(t); clearTimeout(u); }; }, [hit, q, sec, at]);

  // Une valeur ramenée à celle en place n'est plus un changement.
  const put = (k: string, v: any) => { setErr(''); setDraft((d) => { const s = by(k)!; const x = { ...d }; const back = v === undefined || (v !== null && s.t !== 'secret' && !s.broken && same(s.t === 'int' ? Number(v) : v, s.value) && String(v) !== ''); if (back) delete x[k]; else x[k] = v; return x; }); };
  const putCode = (c: Code, v: { code: string; enabled: boolean }) => { setErr(''); setCd((d) => { const x = { ...d }; if (v.code === c.code && v.enabled === c.enabled) delete x[c.id]; else x[c.id] = v; return x; }); };
  const putSrv = (s: string, k: string, v: string | null | undefined) => { setErr(''); setSd((d) => { const x = { ...(d[s] ?? {}) }; if (v === undefined) delete x[k]; else x[k] = v; const r = { ...d, [s]: x }; if (!Object.keys(x).length) delete r[s]; return r; }); };
  const cancel = () => { setDraft({}); setCd({}); setSd({}); setErr(''); setCode(''); };

  // Chaque partie enregistrée quitte la liste : après un refus, il ne reste que ce qui n'est pas passé.
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (busy || bad) return; setBusy(true); setErr('');
    try {
      if (nSet) {
        const values = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v !== null && by(k)?.t === 'int' ? Number(v) : v]));
        setData('/admin/settings', await api<Data>('/admin/settings', { method: 'PUT', body: { values, seen: Object.fromEntries(Object.keys(values).map((k) => [k, by(k)?.at ?? null])), ...(needCode ? { code } : {}) } })); setDraft({}); setCode('');
      }
      for (const [id, v] of Object.entries(cd)) { setData('/admin/codes', await api(`/admin/codes/${id}`, { method: 'PUT', body: v })); setCd((d) => { const x = { ...d }; delete x[id]; return x; }); }
      for (const [k, v] of Object.entries(sd)) {
        await api(`/admin/server/${k}`, { method: 'PUT', body: { set: Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null)), del: Object.keys(v).filter((x) => v[x] === null) } });
        await srv.reload(); setSd((d) => { const x = { ...d }; delete x[k]; return x; });
      }
      say('Réglages enregistrés');
    } catch (x: any) { setErr(x.message); }
    setBusy(false);
  }

  const found = useMemo(() => {
    const w = norm(q).split(/\s+/).filter(Boolean); if (!w.length) return [];
    const all = [...items.map((s) => ({ sec: s.sec as AdminSec, sub: '', k: s.k, l: s.l, x: s.k })), ...(cod.data?.codes ?? []).map((c) => ({ sec: 'codes' as AdminSec, sub: '', k: c.id, l: c.l, x: c.code })),
      ...(srv.data?.sections ?? []).flatMap((s) => [...s.opts.map((o) => ({ l: o.l, k: o.k })), ...s.extra.map((o) => ({ l: o.k, k: o.k }))].map((o) => ({ sec: 'serveur' as AdminSec, sub: s.k, k: `${s.k}.${o.k}`, l: o.l, x: `${o.k} ${s.l}` })))];
    return all.filter((r) => { const h = norm(`${r.l} ${r.x} ${ADMIN_ITEMS.find((i) => i.k === r.sec)?.l}`); return w.every((y) => h.includes(y)); }).slice(0, 40);
  }, [q, items, cod.data, srv.data]);

  useTitle(ADMIN_ITEMS.find((x) => x.k === sec)?.l, 'Admin');
  if (!me) return null;
  const go = async (href: string) => { if (href.startsWith('/admin') || await leave()) router.push(href); };
  const palItems: CmdItem[] = [...adminCmd(go), { kind: 'Page', t: 'Tous les clients', go: () => go('/') }, ...(cls ?? []).map((c) => ({ kind: 'Client', t: c.name, s: `${c.partner.name}, ${c.city}`, go: () => go(`/clients/${c.id}`) }))];
  const denied = me.kind !== 'GC' || set.status === 403; const cur = ADMIN_ITEMS.find((x) => x.k === sec)!;
  const plain = (skip: string[] = []) => items.filter((s) => s.sec === sec && !skip.includes(s.k)).map((s) => s.k === 'calls.hours' ? <WeekHours key={s.k} {...p(s.k)} /> : <SettingRow key={s.k} s={s} draft={draft} set={put} hit={hit} />);
  const p = (k: string) => ({ s: by(k)!, draft, set: put, hit });
  const body = denied ? <p className="err">Cette page est réservée aux équipes GC.</p>
    : q ? <div className="adb adfound">{found.map((r) => <button key={`${r.sec}-${r.k}`} onClick={() => { setQ(''); if (r.sub) setAt(r.sub); setHit(r.k); router.push(`/admin?s=${r.sec}`); }}><span><b>{r.l}</b><small>{ADMIN_ITEMS.find((i) => i.k === r.sec)?.l}{r.sub ? ` · ${srv.data?.sections.find((s) => s.k === r.sub)?.l}` : ''}</small></span><ChevronRight size={16} /></button>)}{!found.length && <p className="mute">Aucun réglage ne correspond à « {q} ».</p>}</div>
    : sec === 'etat' ? <StateView /> : sec === 'maj' ? <WazoUpdate say={say} /> : sec === 'journal' ? <Journal />
    : sec === 'codes' ? (cod.data ? <Codes list={cod.data.codes} draft={cd} set={putCode} hit={hit} /> : cod.error ? <p className="err">{cod.error}</p> : <Wait />)
    : sec === 'serveur' ? (srv.data ? <ServerSettings secs={srv.data.sections} draft={sd} set={putSrv} at={at} onAt={setAt} hit={hit} /> : srv.error ? <p className="err">{srv.error}</p> : <Wait />)
    : !set.data ? (set.error ? <p className="err">{set.error}</p> : <Wait />)
    : sec === 'liaisons' ? <Links items={items.filter((s) => s.sec === 'liaisons')} draft={draft} set={put} hit={hit} reload={set.reload} say={say} />
    : sec === 'charge' ? <LoadView><div className="adb ad2">{plain()}</div></LoadView>
    : sec === 'clients' ? <div className="adb"><Numbering {...p('clients.numbering')} labels={set.data.numLabels} />{plain(['clients.numbering'])}</div>
    : sec === 'modeles' ? <Templates {...p('clients.templates')} groupStrats={by('calls.groupStrat')?.o ?? []} queueStrats={by('calls.queueStrat')?.o ?? []} />
    : sec === 'operateurs' ? <><Operators {...p('operators.models')} builtin={set.data.builtin} usage={set.data.usage} /><div className="adb ad2">{plain(['operators.models'])}</div></>
    : sec === 'postes' ? <><div className="adb ad2">{plain(['phones.defaults'])}</div><PhoneDefaults {...p('phones.defaults')} cat={set.data.phones} /></>
    : <div className="adb ad2">{plain()}</div>;
  return (
    <div className="sh scr">
      <AdminSide me={me} cur={sec} onPal={openPal} mod={mod} leave={leave} />
      <main className="main" id="contenu" tabIndex={-1}>
        <div className="hdr"><div className="hrow"><div><h1>{cur.l}</h1></div>
          {GLOBAL.has(sec) && !denied && !q && <span className="pill warn">Tous les clients</span>}
          {!denied && <label className="srch"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Trouver un réglage" aria-label="Trouver un réglage" /></label>}</div></div>
        <div className="body adbody" key={q ? 'q' : sec}>{body}</div>
        {n > 0 && <form className="adbar" onSubmit={save} aria-label="Changements à enregistrer">
          <b>{n} changement{n > 1 ? 's' : ''}</b>{err && <span className="ade" role="alert">{err}</span>}<span style={{ flex: 1 }} />
          {needCode && <input className="in num" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="Code à 6 chiffres" aria-label="Code de double authentification" />}
          <button type="button" className="btn ghost" onClick={cancel} disabled={busy}>Annuler</button>
          <button className="btn pri" disabled={busy || bad || (needCode && code.length !== 6)}>{busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />}{nCod || nSrv ? 'Enregistrer pour tous les clients' : 'Enregistrer'}</button>
        </form>}
      </main>
      <CmdPalette open={pal} onClose={() => setPal(false)} items={palItems} />
      <Toast text={toast} />
    </div>);
}
export default function Page() { return <Suspense fallback={null}><Admin /></Suspense>; }
