'use client';
import { Pop } from '@/components/Pop';
// Outils de maintenance des postes physiques : lien de provisioning, préparation
// d'un poste depuis le stock (adresse MAC, numéro de série) et accès sécurisé au
// mot de passe d'administration de chaque poste.
import { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, Check, Copy, Eye, EyeOff, KeyRound, Link2, Loader2, PackagePlus, Radar, RefreshCw, ShieldAlert, ShieldCheck, Trash2, Unlink, Wrench, X } from 'lucide-react';
import { api } from '@/lib/api';
import { Q } from './rk-ui';
import { BorneFields, type BRow, type HRow, type Model } from './Borne';
import './postes-settings.css';
import './postes-cycle.css';

function useCopy() {
  const [k, setK] = useState('');
  return { k, copy: async (v: string, key: string) => { await navigator.clipboard.writeText(v).catch(() => null); setK(key); setTimeout(() => setK(''), 1800); } };
}

// Bornes proposées en tuiles (les packs W7xP et W5xP restent reconnus, mais on choisit la borne).
const TILES = ['W70B', 'W60B', 'W75DM', 'W80DM', 'W90 DM', 'DP750', 'DP752'];
type Form = { mac: string; sn: string; kind: string; model: string; lineId: string; hs: HRow[]; bs: BRow[] };

// Lien de provisioning du client, et bouton qui ouvre la préparation d'un poste dans le panneau de droite.
export function ProvisioningCard({ id, isGc, onPrepare }: { id: string; isGc: boolean; onPrepare: () => void }) {
  const [prov, setProv] = useState<{ url: string; ready: boolean; keyed?: boolean; strict?: boolean } | null>(null);
  const { k, copy } = useCopy();
  useEffect(() => { api<{ url: string; ready: boolean; keyed: boolean; strict: boolean }>(`/clients/${id}/devices/provisioning`).then(setProv).catch(() => setProv({ url: '', ready: false })); }, [id]);
  return (
    <div className="pvc">
      <div className="pvl">
        <span className="ni"><Link2 size={16} /></span>
        <div className="pvlt"><b>Lien de provisioning<Q t="À mettre dans l’option DHCP 66 du réseau du client, dans la page Auto Provision du poste, ou chez le service de redirection du fabricant (Yealink RPS, Grandstream GDMS, Fanvil FDPS). Un poste qui l’utilise arrive dans « À attribuer » de ce client." />{prov?.keyed && <span className="chip" title="Ce lien contient la clé du client : ne le publie pas"><ShieldCheck size={12} />Clé du client</span>}</b>
          {prov?.ready ? <span className="pst-prov"><code className="mono" title={prov.url}>{prov.url}</code>
            <button className={`btn sm2 ${k === 'url' ? 'ok2' : ''}`} onClick={() => copy(prov.url, 'url')}>{k === 'url' ? <><Check size={14} />Copié</> : <><Copy size={14} />Copier</>}</button></span>
            : <small className="err">{prov ? 'Adresse publique du serveur non réglée dans Wazo' : 'Lecture…'}</small>}</div>
        {isGc && <button className="btn pri sm2" onClick={onPrepare}><PackagePlus size={14} />Préparer un poste</button>}
      </div>
    </div>
  );
}

// Préparation d'un poste ou d'une borne depuis le stock, affichée dans le panneau de droite
// de l'écran Postes (plus de volet par-dessus la page). onTitle remonte le titre au panneau.
export function PreparePoste({ id, freeLines, say, onDone, onCancel, onTitle }: { id: string; freeLines: { lineId: number; ext: string; who: string }[]; say: (t: string) => void; onDone: () => void; onCancel: () => void; onTitle?: (t: string) => void }) {
  const [form, setForm] = useState<Form>({ mac: '', sn: '', kind: 'poste', model: '', lineId: '', hs: [], bs: [] });
  const [models, setModels] = useState<Model[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Model[]>(`/clients/${id}/devices/models`).then(setModels).catch(() => null); }, [id]);
  const bornes = models.filter((m) => m.role === 'borne' && TILES.includes(m.model));
  const desk = models.filter((m) => !m.role || m.role === 'poste');
  const cur = form.kind !== 'poste' ? models.find((m) => m.id === form.kind) ?? null : null;
  const chosen = cur ?? (form.model ? models.find((m) => m.id === form.model) ?? null : null);
  const yealink = chosen?.brand === 'Yealink';
  const handsetModels = cur ? models.filter((m) => m.role === 'combine' && m.brand === cur.brand).map((m) => m.model) : [];
  const macOk = /^[0-9a-fA-F]{12}$/.test(form.mac.replace(/[^0-9a-fA-F]/g, ''));
  useEffect(() => { onTitle?.(cur ? `Préparer une borne ${cur.model.replace(' ', '')}` : 'Préparer un poste'); }, [cur?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickKind = (kind: string) => setForm({ ...form, kind, hs: kind === 'poste' ? [] : form.hs.length ? form.hs : [{ model: models.find((m) => m.role === 'combine' && m.brand === models.find((x) => x.id === kind)?.brand)?.model ?? 'W73H', ipui: '', lineId: freeLines[0]?.lineId ?? null }], bs: kind === 'poste' ? [] : form.bs });

  async function prepare(e: React.FormEvent) {
    e.preventDefault(); if (!macOk || busy || (yealink && !form.sn.trim())) return;
    setBusy(true);
    try {
      const body = cur
        ? { mac: form.mac, sn: form.sn || undefined, model: cur.id, handsets: form.hs, bases: (cur.bases ?? 0) > 0 ? form.bs : [] }
        : { mac: form.mac, sn: form.sn || undefined, model: form.model || undefined, lineId: form.lineId ? Number(form.lineId) : undefined };
      const r = await api<{ mac: string; assigned: boolean }>(`/clients/${id}/devices`, { method: 'POST', body });
      say(cur ? `Borne ${r.mac} prête : ses comptes s’enregistrent dès qu’elle est branchée` : r.assigned ? `Poste ${r.mac} prêt : il prendra sa ligne dès qu’il sera branché` : `Poste ${r.mac} déclaré : attribue-le à une ligne dans « À attribuer »`);
      onDone();
    } catch (err: any) { say(err.message); }
    setBusy(false);
  }

  return (
    <form className="acf pvf pvf-in" onSubmit={prepare}>
      <div className="mdl-tiles" role="group" aria-label="Modèle">
        <button type="button" className="mdl-tile" aria-pressed={form.kind === 'poste'} onClick={() => pickKind('poste')}><b>Poste de bureau</b><small>1 ligne</small></button>
        {bornes.map((m) => <button type="button" key={m.id} className="mdl-tile" aria-pressed={form.kind === m.id} onClick={() => pickKind(m.id)}>
          <b>{m.model.replace(' ', '')}</b><small>{(m.bases ?? 0) > 0 ? `Multicellule · ${m.lines} comptes` : `Borne · ${m.lines} comptes`}</small></button>)}
      </div>
      <label className="fl"><span>Adresse MAC</span><input className="in mono" autoFocus value={form.mac} onChange={(e) => setForm({ ...form, mac: e.target.value })} placeholder="80:5E:C0:55:08:0D" maxLength={32} /></label>
      <label className="fl"><span>Numéro de série{yealink ? '' : ' (facultatif)'}</span><input className="in mono" required={yealink} value={form.sn} onChange={(e) => setForm({ ...form, sn: e.target.value })} maxLength={64} /></label>
      {!cur && <>
        <label className="fl"><span>Modèle</span><select className="in" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })}>
          <option value="">Je ne sais pas</option>
          {(['Yealink', 'Grandstream', 'Fanvil'] as const).map((br) => <optgroup key={br} label={br}>{desk.filter((m) => m.brand === br).map((m) => <option key={m.id} value={m.id}>{m.model}{m.kind === 'dect' ? ' (sans fil)' : ''}</option>)}</optgroup>)}</select></label>
        <label className="fl"><span>Ligne</span><select className="in" value={form.lineId} onChange={(e) => setForm({ ...form, lineId: e.target.value })}>
          <option value="">Plus tard (dans « À attribuer »)</option>{freeLines.map((l) => <option key={l.lineId} value={l.lineId}>{l.ext} · {l.who}</option>)}</select></label>
      </>}
      {cur && <BorneFields m={cur} handsetModels={handsetModels.length ? handsetModels : ['W73H']} free={freeLines} hs={form.hs} bs={form.bs} onHs={(hs) => setForm({ ...form, hs })} onBs={(bs) => setForm({ ...form, bs })} />}
      {form.mac && !macOk && <p className="hint err" style={{ gridColumn: '1/-1', margin: 0 }}>Adresse MAC : 12 caractères hexadécimaux (0 à 9, A à F).</p>}
      <div className="acfa"><button type="button" className="btn ghost" onClick={onCancel}>Annuler</button><button className="btn pri" disabled={!macOk || busy || (yealink && !form.sn.trim())}>{busy ? <Loader2 size={15} className="spin" /> : <PackagePlus size={15} />}{cur ? 'Préparer la borne' : 'Préparer'}</button></div>
    </form>
  );
}

// Accès au poste (comptes GC) : identifiant, mot de passe révélé après un code de
// double authentification, masqué au bout de 30 secondes. Rien n'est gardé dans le navigateur.
export function DeviceAccess({ id, deviceId, say }: { id: string; deviceId: string; say: (t: string) => void }) {
  const [st, setSt] = useState<{ secured: boolean; username: string } | null>(null);
  const [ask, setAsk] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [pw, setPw] = useState<{ username: string; password: string; shared: boolean } | null>(null);
  const [left, setLeft] = useState(0);
  const { k, copy } = useCopy();
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const base = `/clients/${id}/devices/${deviceId}`;

  useEffect(() => { setPw(null); setAsk(false); setCode(''); api<{ secured: boolean; username: string }>(`${base}/access`).then(setSt).catch(() => setSt(null)); }, [base]);
  useEffect(() => () => { if (tick.current) clearInterval(tick.current); }, []);
  function show(r: { username: string; password: string; shared: boolean }) {
    setPw(r); setLeft(30); if (tick.current) clearInterval(tick.current);
    tick.current = setInterval(() => setLeft((n) => { if (n <= 1) { clearInterval(tick.current!); setPw(null); return 0; } return n - 1; }), 1000);
  }
  async function reveal(e: React.FormEvent) {
    e.preventDefault(); if (!/^\d{6}$/.test(code)) return;
    setBusy('rev');
    try { show(await api(`${base}/reveal`, { method: 'POST', body: { code } })); setAsk(false); setCode(''); }
    catch (err: any) { say(err.message); setCode(''); }
    setBusy('');
  }
  async function secure() {
    if (st?.secured && !window.confirm('Changer le mot de passe de ce poste ? Wazo lui enverra le nouveau à sa prochaine synchronisation.')) return;
    setBusy('sec');
    try { setSt(await api(`${base}/secure`, { method: 'POST', body: {} })); setPw(null); say(st?.secured ? 'Nouveau mot de passe envoyé au poste' : 'Ce poste a maintenant son propre mot de passe'); }
    catch (err: any) { say(err.message); }
    setBusy('');
  }
  if (!st) return null;

  return (
    <section className="dacc">
      <h4><KeyRound size={15} />Accès au poste</h4>
      <div className={`dacs ${st.secured ? 'ok' : 'warn'}`}>{st.secured ? <><ShieldCheck size={14} />Mot de passe propre à ce poste</> : <><ShieldAlert size={14} />Mot de passe commun à tous les postes non sécurisés</>}</div>
      <dl className="dl2"><dt>Identifiant</dt><dd className="mono">{st.username}</dd>
        <dt>Mot de passe</dt><dd className="mono dpw">{pw ? <>{pw.password}<button className="ico" onClick={() => copy(pw.password, 'pw')} aria-label="Copier le mot de passe">{k === 'pw' ? <Check size={14} /> : <Copy size={14} />}</button><small>masqué dans {left} s</small><button className="ico" onClick={() => setPw(null)} aria-label="Masquer"><EyeOff size={14} /></button></> : '••••••••••••'}</dd></dl>
      {ask ? (
        <form className="dcode" onSubmit={reveal}>
          <input className="in mono" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="Code à 6 chiffres" aria-label="Code de double authentification" />
          <button className="btn pri sm2" disabled={code.length !== 6 || busy === 'rev'}>{busy === 'rev' ? <Loader2 size={14} className="spin" /> : <Eye size={14} />}Afficher</button>
          <button type="button" className="ico" onClick={() => { setAsk(false); setCode(''); }} aria-label="Annuler"><X size={15} /></button>
        </form>
      ) : (
        <div className="dacb">
          {!pw && <button className="btn sm2" onClick={() => setAsk(true)}><Eye size={14} />Afficher le mot de passe</button>}
          <button className="btn ghost sm2" disabled={busy === 'sec'} onClick={secure}>{busy === 'sec' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}{st.secured ? 'Changer le mot de passe' : 'Donner un mot de passe propre'}</button>
        </div>)}
    </section>
  );
}

// Cycle de vie du poste (comptes GC) : remplacer un poste en panne, le dissocier de sa
// ligne ou le supprimer. Chaque action demande une confirmation et part dans l'historique.
type Cand = { id: string; mac: string; model: string; ip: string; src: 'client' | 'reseau' };
export function DeviceLifecycle({ id, deviceId, mac, ext, lineId, borne, say, onDone }: { id: string; deviceId: string; mac: string; ext: string; lineId?: number; borne?: { used: number }; say: (t: string) => void; onDone: () => void }) {
  const [mode, setMode] = useState<'' | 'rep' | 'dis' | 'del'>('');
  const [cands, setCands] = useState<Cand[] | null>(null);
  const [pick, setPick] = useState('');
  const [nmac, setNmac] = useState('');
  const [drop, setDrop] = useState(false);
  const [over, setOver] = useState(false);
  const [rmOld, setRmOld] = useState(true);
  const [busy, setBusy] = useState(false);
  const base = `/clients/${id}/devices/${deviceId}`;
  // Borne DECT avec d'autres lignes : dissocier ne retire que la ligne affichée.
  const others = borne && borne.used > 1 ? borne.used - 1 : 0;
  useEffect(() => { setMode(''); setPick(''); setNmac(''); setCands(null); }, [deviceId]);
  useEffect(() => { if (mode === 'rep' && !cands) api<Cand[]>(`${base}/candidates`).then(setCands).catch(() => setCands([])); }, [mode, cands, base]);
  const macOk = /^[0-9a-fA-F]{12}$/.test(nmac.replace(/[^0-9a-fA-F]/g, ''));
  const chosen = cands?.find((c) => c.id === pick) ?? null;
  const canRep = !!chosen || macOk;

  async function run(fn: () => Promise<string>) {
    if (busy) return; setBusy(true);
    try { say(await fn()); setMode(''); onDone(); } catch (e: any) { say(`Échec : ${e.message}`); onDone(); }
    setBusy(false);
  }
  const replace = () => run(async () => {
    const r = await api<{ mac: string; password: string; oldRemoved: boolean }>(`${base}/replace`, { method: 'POST', body: { ...(chosen ? { deviceId: chosen.id } : { mac: nmac }), removeOld: rmOld } });
    return `Poste ${ext} remplacé par ${r.mac}${r.password === 'conservé' ? ', mot de passe conservé' : r.password === 'nouveau' ? ', nouveau mot de passe' : ', mot de passe à reposer'}`;
  });
  const dissociate = () => run(async () => {
    await api(`${base}/dissociate`, { method: 'POST', body: others && lineId ? { lineId } : {} });
    return others ? `Ligne ${ext} retirée de la borne ${mac}` : `Poste ${mac} dissocié, la ligne ${ext} reste en place`;
  });
  const remove = () => run(async () => { await api(base, { method: 'DELETE', body: { confirm: mac } }); return `Poste ${mac} supprimé`; });
  const tab = (m: 'rep' | 'dis' | 'del') => setMode(mode === m ? '' : m);

  return (
    <section className="dacc pcy">
      <h4><Wrench size={15} />Cycle du poste</h4>
      <div className="dacb pcy-t" role="group" aria-label="Actions sur le poste">
        <button className={`btn sm2 ${mode === 'rep' ? 'on' : ''}`} aria-expanded={mode === 'rep'} onClick={() => tab('rep')}><ArrowRightLeft size={14} />Remplacer</button>
        <button className={`btn sm2 ${mode === 'dis' ? 'on' : ''}`} aria-expanded={mode === 'dis'} onClick={() => tab('dis')}><Unlink size={14} />{others ? 'Retirer la ligne' : 'Dissocier'}</button>
        <button className={`btn sm2 pcy-d ${mode === 'del' ? 'on' : ''}`} aria-expanded={mode === 'del'} onClick={() => tab('del')}><Trash2 size={14} />Supprimer</button>
      </div>

      {mode === 'rep' && (
        <Pop><div className="pcy-p" key="rep">
          <div className="pcy-sw">
            <span className="pcy-dv old"><small>Ancien</small><b className="mono">{mac}</b></span>
            <ArrowRightLeft size={16} className="pcy-ar" aria-hidden="true" />
            <span className={`pcy-dv new ${chosen || macOk ? 'set' : ''} ${over ? 'over' : ''}`}
              onDragOver={(e) => { if (drop) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); const v = e.dataTransfer.getData('text/plain'); if (v) { setPick(v); setNmac(''); } }}>
              <small>Nouveau</small><b className="mono">{chosen?.mac || (macOk ? nmac : 'Glisse ou choisis')}</b></span>
          </div>
          <div className="pcy-l"><span className="pk"><Radar size={12} />Postes en attente</span>
            {!cands ? <span className="mute"><Loader2 size={13} className="spin" /></span>
              : cands.length === 0 ? <span className="mute">Aucun poste détecté en attente.</span>
              : <div className="pcy-c">{cands.map((c) => (
                <button key={c.id} type="button" draggable className={`pcy-ci ${pick === c.id ? 'on' : ''}`} aria-pressed={pick === c.id}
                  onDragStart={(e) => { e.dataTransfer.setData('text/plain', c.id); setDrop(true); }} onDragEnd={() => setDrop(false)}
                  onClick={() => { setPick(pick === c.id ? '' : c.id); setNmac(''); }}>
                  <b className="mono">{c.mac || 'MAC inconnue'}</b><small>{c.model}{c.src === 'reseau' ? ' · sans client' : ''}</small></button>))}</div>}
          </div>
          <label className="fl"><span>Ou adresse MAC du nouveau poste</span>
            <input className="in mono" value={nmac} maxLength={32} placeholder="80:5E:C0:55:08:0D" onChange={(e) => { setNmac(e.target.value); setPick(''); }} /></label>
          {nmac && !macOk && <p className="hint err">Adresse MAC : 12 caractères hexadécimaux (0 à 9, A à F).</p>}
          <label className="pcy-ck"><input type="checkbox" checked={rmOld} onChange={(e) => setRmOld(e.target.checked)} />Supprimer l’ancien poste du client</label>
          <div className="acfa"><button className="btn ghost sm2" onClick={() => setMode('')}>Annuler</button>
            <button className="btn pri sm2" disabled={!canRep || busy} onClick={replace}>{busy ? <Loader2 size={14} className="spin" /> : <ArrowRightLeft size={14} />}Remplacer</button></div>
        </div></Pop>)}

      {mode === 'dis' && (
        <Pop><div className="pcy-p pcy-cf" key="dis" role="alertdialog" aria-label="Confirmer la dissociation">
          {others ? <p>La ligne <b className="mono">{ext}</b> quitte la borne <b className="mono">{mac}</b>. Ses {others} autre{others > 1 ? 's' : ''} ligne{others > 1 ? 's restent' : ' reste'}.</p>
            : <p>La ligne <b className="mono">{ext}</b> et son utilisateur restent. Le poste <b className="mono">{mac}</b> repart en attente.</p>}
          <div className="acfa"><button className="btn ghost sm2" onClick={() => setMode('')}>Annuler</button>
            <button className="btn pri sm2" disabled={busy} onClick={dissociate} autoFocus>{busy ? <Loader2 size={14} className="spin" /> : <Unlink size={14} />}{others ? 'Retirer' : 'Dissocier'}</button></div>
        </div></Pop>)}

      {mode === 'del' && (
        <Pop><div className="pcy-p pcy-cf bad" key="del" role="alertdialog" aria-label="Confirmer la suppression">
          {others ? <p>La borne <b className="mono">{mac}</b> sera retirée du client. Ses {others + 1} lignes restent, sans poste.</p>
            : <p>Le poste <b className="mono">{mac}</b> sera retiré du client. La ligne <b className="mono">{ext}</b> reste, sans poste.</p>}
          <div className="acfa"><button className="btn ghost sm2" onClick={() => setMode('')}>Annuler</button>
            <button className="btn dang sm2" disabled={busy} onClick={remove}>{busy ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}Supprimer définitivement</button></div>
        </div></Pop>)}
    </section>
  );
}
