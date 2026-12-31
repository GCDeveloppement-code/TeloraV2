'use client';
// L'espace client une fois connecté : la présentation de Telora (menu à gauche, en-tête, cartes)
// aux couleurs du partenaire. Une rubrique n'existe que si GC l'a permise.
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, CalendarClock, Clock, Hash, Home, Lock, LogOut, Mail, Phone, PhoneForwarded, PhoneMissed, RefreshCw, Settings2, Smartphone, Users, Voicemail, type LucideIcon } from '@/components/icons';
import { ReadingButton } from '@/components/Affichage';
import { ThemeToggle, Toast, useSec } from '@/components/AppRoot';
import { iniOf } from '@/components/services/engine';
import { api } from '@/lib/api';
import { useDisplay } from '@/components/DisplayProvider';
import { askLeave } from '@/components/Ask';
import { Closures, Forwards, Messages } from './Daily';
import { LinesPage, Overview, TeamPage, useStats } from './Figures';
import { Hours } from './Hours';
import { CallBacks, Journal, type Back } from './Journal';
import { Perso } from './Perso';
import { Phones } from './Phones';
import { Ask, Card, Find, PeriodBar, Say, hit, int, useBlock, type HomeData, type Look, type Perm, type Period } from './parts';
import { brandStyle } from './Shell';

type View = 'perso' | 'vue' | 'appels' | 'rappels' | 'numeros' | 'equipe' | 'messages' | 'renvois' | 'telephones' | 'horaires' | 'ouverture';
// Rubrique, titre, icône, couleur du menu, permission.
const VIEWS: [View, string, LucideIcon, string, Perm][] = [['vue', 'Vue d’ensemble', Home, 'ov', 'stats'], ['appels', 'Appels', ArrowRightLeft, 'postes', 'log'], ['rappels', 'À rappeler', PhoneMissed, 'plan', 'miss'], ['numeros', 'Numéros et files', Hash, 'info', 'stats'], ['equipe', 'Équipe', Users, 'users', 'people'],
  ['messages', 'Messages', Voicemail, 'sons', 'vm'], ['renvois', 'Renvois', PhoneForwarded, 'serv', 'fwd'], ['telephones', 'Téléphones', Smartphone, 'users', 'phone'], ['horaires', 'Horaires', Clock, 'plan', 'hours'], ['ouverture', 'Fermetures', CalendarClock, 'act', 'exc'], ['perso', 'Personnaliser', Settings2, 'postes', 'look']];
const GROUPS: [string, View[]][] = [['Vos appels', ['vue', 'appels', 'rappels', 'numeros', 'equipe']], ['Au quotidien', ['messages', 'renvois', 'telephones', 'horaires', 'ouverture', 'perso']]];
const DATED: View[] = ['vue', 'appels', 'numeros', 'equipe'];

export function Cockpit({ first, onOut }: { first: HomeData; onOut: () => void }) {
  const [h, setH] = useState(first), [toast, setToast] = useState(''), [period, setPeriod] = useState<Period>({ period: '7d' });
  const allowed = VIEWS.filter(([k, , , , p]) => h.perms[p] && (k !== 'equipe' || h.perms.stats));
  const read = useCallback((): View | '' => (new URLSearchParams(window.location.search).get('page') as View) ?? '', []);
  const [want, setWant] = useState<View | ''>(read);
  const cur = allowed.find(([k]) => k === want) ?? allowed[0] ?? null, view = cur?.[0] ?? null;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null), saving = useRef<ReturnType<typeof setTimeout> | null>(null), last = useRef(Date.now()), title = useRef<HTMLHeadingElement>(null);
  const say = useCallback((t: string) => { setToast(t); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setToast(''), 5000); }, []);
  const fail = useCallback((e: any) => { if (e.status === 401) onOut(); else say(e.message); }, [onOut, say]);
  const put = useCallback((d: HomeData) => { last.current = Date.now(); setH((o) => (saving.current ? { ...d, look: o.look } : d)); }, []);
  const ctx = useRef({ say, fail });
  // Design et icônes suivent l'accès du client ; clair ou sombre et les aides à la lecture restent à l'appareil.
  const { set } = useDisplay(), { skin, ico } = h.look;
  useEffect(() => set({ skin, ico }), [set, skin, ico]);
  const latest = useRef(h.look); latest.current = h.look;
  const look = useCallback((n: Partial<Look>, save = true) => {
    latest.current = { ...latest.current, ...n }; const all = latest.current;
    setH((o) => ({ ...o, look: all }));
    if (!save) return;
    if (saving.current) clearTimeout(saving.current);
    saving.current = setTimeout(() => { const { logo: _, ...body } = latest.current; saving.current = null; api('/portal/look', { method: 'PUT', body }).catch(fail); }, 600);
  }, [fail]);
  useSec(cur?.[3] ?? 'ov');

  // L'état ouvert ou fermé change avec l'heure : relu toutes les 5 minutes et au retour sur la page.
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible' && Date.now() - last.current > 60_000) { last.current = Date.now(); api<HomeData>('/portal').then(put).catch((e) => { if (e.status === 401) fail(e); }); } };
    const t = setInterval(again, 300_000);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', again); };
  }, [put, fail]);
  // Chaque rubrique a son adresse : le bouton Précédent du navigateur marche.
  useEffect(() => { const f = () => setWant(read()); window.addEventListener('popstate', f); return () => window.removeEventListener('popstate', f); }, [read]);
  const dirty = useRef(false);
  const go = async (v: View) => { if (v === view || (dirty.current && !(await askLeave()))) return; window.history.pushState(null, '', `?page=${v}${window.location.hash}`); setWant(v); window.scrollTo(0, 0); title.current?.focus({ preventScroll: true }); };

  return (
    <Say.Provider value={ctx.current}>
      <div className="cl scr esp-cl" style={brandStyle(h.partner.color)}>
        <Menu h={h} view={view} allowed={allowed.map((x) => x[0])} go={go} onOut={onOut} period={period} setPeriod={setPeriod} title={title} heading={cur?.[1] ?? 'Votre téléphonie'} put={put} look={look} dirty={dirty} />
        <Toast text={toast} />
      </div>
    </Say.Provider>
  );
}

type P = { h: HomeData; view: View | null; allowed: View[]; go: (v: View) => void; onOut: () => void; period: Period; setPeriod: (p: Period) => void; title: React.RefObject<HTMLHeadingElement | null>; heading: string; put: (d: HomeData) => void; look: (n: Partial<Look>, save?: boolean) => void; dirty: React.RefObject<boolean> };
function Menu({ h, view, allowed, go, onOut, period, setPeriod, title, heading, put, look, dirty }: P) {
  const [back, setBack] = useState<{ total: number; calls: Back[] } | null>(null), [backErr, setBackErr] = useState(''), [q, setQ] = useState('');
  const miss = h.perms.miss, found = (c: Back) => hit(q, c.num, c.name, c.line.num, c.line.label);
  useEffect(() => {
    if (!miss) return;
    const load = () => { if (document.visibilityState === 'visible') api('/portal/missed').then((d) => { setBack(d); setBackErr(''); }, (e) => { if (e.status === 401) onOut(); else setBackErr(e.message); }); };
    load(); const t = setInterval(load, 120_000); return () => clearInterval(t);
  }, [miss, onOut]);
  // Le client a mis son nom ou son logo : le partenaire passe à côté du contact.
  const { contact: c, look: l } = h, own = !!(l.name || l.logo), brand = own ? l.name || h.client : h.partner.name;
  return (<>
    <nav className="rail" aria-label="Menu">
      <div className="esp-br">{l.logo ? <img src={`/api/portal/logo?v=${l.logo}`} alt="" /> : <span className="mg2" aria-hidden="true">{iniOf(brand)}</span>}<b>{brand}</b></div>
      {GROUPS.map(([g, l]) => { const on = VIEWS.filter(([k]) => l.includes(k) && allowed.includes(k)); return on.length > 0 && <div key={g} style={{ display: 'contents' }}><p className="rg">{g}</p>
        {on.map(([k, t, I, sec]) => <button key={k} type="button" data-h={sec} className={`mi ${view === k ? 'on' : ''}`} aria-current={view === k ? 'page' : undefined} onClick={() => go(k)}><I size={16} /><span>{t}</span>{k === 'rappels' && !!back?.total && <span className="esp-n" aria-label={`${back.total} à rappeler`}>{back.total}</span>}</button>)}</div>; })}
      <span className="rsp" />
      {(own || c.phone || c.email) && <div className="esp-ct2"><p className="rg">{own ? h.partner.name : 'Un autre changement ?'}</p>{c.phone && <a href={`tel:${c.phone.replace(/[ .]/g, '')}`}><Phone size={15} />{c.phone}</a>}{c.email && <a href={`mailto:${c.email}`}><Mail size={15} />{c.email}</a>}</div>}
      <div className="ub"><span className="esp-ac"><ReadingButton /></span><ThemeToggle /><button type="button" className="ico" aria-label="Se déconnecter" title="Se déconnecter" onClick={() => api('/portal/logout', { method: 'POST', body: {} }).catch(() => null).then(onOut)}><LogOut size={17} /></button></div>
    </nav>
    <main className="cm" id="contenu" tabIndex={-1}>
      <div className="chd"><div className="chl">{brand !== h.client && <p className="esp-cn">{h.client}</p>}<div className="cht"><h1 ref={title} tabIndex={-1}>{heading}</h1></div><div className="chs"><Status s={h.state} />{h.perms.stats && <Live />}</div></div>
        <div className="cacts"><OpenClose s={h.state} put={put} /></div></div>
      <div className="cb2"><div className="tab2" key={view}>
        {!view && <p className="mute">Aucune rubrique n’est ouverte pour le moment.</p>}
        {view && DATED.includes(view) && view !== 'appels' && <Dated view={view} period={period} setPeriod={setPeriod} home={h.look.home} back={miss ? back?.calls ?? null : null} go={go} log={allowed.includes('appels')} />}
        {view === 'appels' && <><PeriodBar period={period} setPeriod={setPeriod} /><Journal period={period} people={h.perms.people} /></>}
        {view === 'rappels' && <Card title="Appels sans réponse des 7 derniers jours" right={!!back?.calls.length && <Find label="Chercher un numéro ou un nom" value={q} onChange={setQ} />}>{backErr && !back ? <p role="alert">{backErr}</p> : back ? q.trim() && !back.calls.some(found) ? <p className="mute">Aucun appel ne correspond.</p> : <CallBacks list={back.calls.filter(found)} /> : <p className="mute">Lecture…</p>}</Card>}
        {view === 'messages' && <Messages />}
        {view === 'renvois' && <Forwards />}
        {view === 'telephones' && <Phones />}
        {view === 'horaires' && <Hours onHome={put} dirty={dirty} />}
        {view === 'perso' && <Perso h={h} look={look} />}
        {view === 'ouverture' && <Closures list={h.closures} onHome={put} />}
      </div></div>
    </main>
  </>);
}

function Dated({ view, period, setPeriod, home, back, go, log }: { view: View; period: Period; setPeriod: (p: Period) => void; home: Look['home']; back: Back[] | null; go: (v: View) => void; log: boolean }) {
  const { data: d, wait, busy } = useStats(period), [q, setQ] = useState('');
  return (<>
    <PeriodBar period={period} setPeriod={setPeriod}>{view === 'vue' && d && <span className="mute">{d.before ? `Comparé ${d.versus}` : 'Pas encore de période précédente à comparer'}</span>}
      {view !== 'vue' && <Find label={view === 'numeros' ? 'Chercher un numéro ou une file' : 'Chercher une personne'} value={q} onChange={setQ} />}</PeriodBar>
    {wait ?? (view === 'vue' ? <Overview d={d!} busy={busy} home={home} back={back} onBack={() => go('rappels')} onCalls={log ? () => go('appels') : null} /> : view === 'numeros' ? <LinesPage d={d!} busy={busy} period={period} q={q} /> : <TeamPage list={d!.people ?? []} busy={busy} q={q} />)}
  </>);
}

function Status({ s }: { s: HomeData['state'] }) {
  if (!s) return null;
  if ('error' in s) return <span className="chi" role="alert"><span className="dot fail" />{s.error}</span>;
  return <span className="chi esp-stt"><span className={`dot ${s.open ? 'ok' : 'fail'}`} /><b>{s.open ? 'Ouvert' : 'Fermé'}</b><span>{s.line}</span></span>;
}
function Live() {
  const { data } = useBlock<{ total: number; ringing: number }>('/portal/live', 30_000);
  return data ? <span className="chi"><Phone size={15} /><span><b className="num">{int(data.total)}</b> appel{data.total > 1 ? 's' : ''} en cours{data.ringing ? `, dont ${data.ringing} qui sonne${data.ringing > 1 ? 'nt' : ''}` : ''}</span></span> : null;
}
function OpenClose({ s, put }: { s: HomeData['state']; put: (d: HomeData) => void }) {
  const [ask, setAsk] = useState(false), [busy, setBusy] = useState(false);
  const c = useContext(Say);
  if (!s || 'error' in s || !s.can) return null;
  async function act(path: string, done: string) {
    setBusy(true);
    try { put(await api<HomeData>(path, { method: 'POST', body: {} })); c.say(done); } catch (e) { c.fail(e); }
    setBusy(false); setAsk(false);
  }
  return (<>{s.open && <button type="button" className="btn clbtn" onClick={() => setAsk(true)}><Lock size={14} />Fermer jusqu’à demain</button>}
    {s.byClosure && <button type="button" className="btn pri" disabled={busy} onClick={() => act('/portal/reopen', 'Vous êtes de nouveau ouvert')}><RefreshCw size={14} />Rouvrir maintenant</button>}
    {ask && <Ask title="Fermer jusqu’à demain ?" ok="Fermer" busy={busy} onOk={() => act('/portal/close', 'Vous êtes fermé')} onClose={() => setAsk(false)}><p>{s.ifClosed}</p></Ask>}</>);
}
