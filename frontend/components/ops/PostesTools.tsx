'use client';
// Outils de maintenance des postes physiques : lien de provisioning, préparation
// d'un poste depuis le stock (adresse MAC, numéro de série) et accès sécurisé au
// mot de passe d'administration de chaque poste.
import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Link2, Loader2, PackagePlus, RefreshCw, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { api } from '@/lib/api';

function useCopy() {
  const [k, setK] = useState('');
  return { k, copy: async (v: string, key: string) => { await navigator.clipboard.writeText(v).catch(() => null); setK(key); setTimeout(() => setK(''), 1800); } };
}

export function ProvisioningCard({ id, isGc, freeLines, say, onDone }: { id: string; isGc: boolean; freeLines: { lineId: number; ext: string; who: string }[]; say: (t: string) => void; onDone: () => void }) {
  const [prov, setProv] = useState<{ url: string; ready: boolean; keyed?: boolean; strict?: boolean } | null>(null);
  const [form, setForm] = useState<{ mac: string; sn: string; model: string; lineId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { k, copy } = useCopy();
  useEffect(() => { api<{ url: string; ready: boolean; keyed: boolean; strict: boolean }>(`/clients/${id}/devices/provisioning`).then(setProv).catch(() => setProv({ url: '', ready: false })); }, [id]);
  const macOk = form && /^[0-9a-fA-F]{12}$/.test(form.mac.replace(/[^0-9a-fA-F]/g, ''));

  async function prepare(e: React.FormEvent) {
    e.preventDefault(); if (!form || !macOk || busy) return;
    setBusy(true);
    try {
      const r = await api<{ mac: string; assigned: boolean }>(`/clients/${id}/devices`, { method: 'POST', body: { mac: form.mac, sn: form.sn || undefined, model: form.model || undefined, lineId: form.lineId ? Number(form.lineId) : undefined } });
      say(r.assigned ? `Poste ${r.mac} prêt : il prendra sa ligne dès qu’il sera branché` : `Poste ${r.mac} déclaré : attribue-le à une ligne dans « À attribuer »`);
      setForm(null); onDone();
    } catch (err: any) { say(err.message); }
    setBusy(false);
  }

  return (
    <div className="pvc">
      <div className="pvl">
        <span className="ni"><Link2 size={16} /></span>
        <div className="pvlt"><b>Lien de provisioning</b>
          {prov?.ready ? <code className="mono">{prov.url}</code> : <small className="err">{prov ? 'Adresse publique du serveur non réglée dans Wazo' : 'Lecture…'}</small>}
          <small>À mettre dans l’option DHCP 66 du réseau du client, dans la page Auto Provision du poste, ou chez le service de redirection du fabricant (Yealink RPS, Grandstream GDMS, Fanvil FDPS).</small>
          {prov?.keyed && <small className="pvkey"><ShieldCheck size={13} />Ce lien contient la clé de ce client{prov.strict ? ' : sans elle, le serveur ne donne aucune configuration' : ''}. Un poste qui l’utilise arrive directement dans « À attribuer » de ce client. Ne le publie pas.</small>}</div>
        {prov?.ready && <button className={`btn sm2 ${k === 'url' ? 'ok2' : ''}`} onClick={() => copy(prov.url, 'url')}>{k === 'url' ? <><Check size={14} />Copié</> : <><Copy size={14} />Copier</>}</button>}
        {isGc && !form && <button className="btn pri sm2" onClick={() => setForm({ mac: '', sn: '', model: '', lineId: '' })}><PackagePlus size={14} />Préparer un poste</button>}
      </div>
      {form && (
        <form className="acf pvf" onSubmit={prepare}>
          <p className="hint" style={{ gridColumn: '1/-1', margin: 0 }}>Le poste est déclaré dans Wazo avant d’être branché. Dès qu’il contacte le serveur, il reçoit sa ligne et un mot de passe d’administration qui n’appartient qu’à lui.</p>
          <label className="fl"><span>Adresse MAC</span><input className="in mono" autoFocus value={form.mac} onChange={(e) => setForm({ ...form, mac: e.target.value })} placeholder="80:5E:C0:55:08:0D" maxLength={32} /></label>
          <label className="fl"><span>Numéro de série (facultatif)</span><input className="in mono" value={form.sn} onChange={(e) => setForm({ ...form, sn: e.target.value })} maxLength={64} /></label>
          <label className="fl"><span>Modèle (facultatif)</span><input className="in" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Yealink T46S" maxLength={80} /></label>
          <label className="fl"><span>Ligne</span><select className="in" value={form.lineId} onChange={(e) => setForm({ ...form, lineId: e.target.value })}>
            <option value="">Plus tard (dans « À attribuer »)</option>{freeLines.map((l) => <option key={l.lineId} value={l.lineId}>{l.ext} · {l.who}</option>)}</select></label>
          {form.mac && !macOk && <p className="hint err" style={{ gridColumn: '1/-1', margin: 0 }}>Adresse MAC : 12 caractères hexadécimaux (0 à 9, A à F).</p>}
          <div className="acfa"><button type="button" className="btn ghost" onClick={() => setForm(null)}>Annuler</button><button className="btn pri" disabled={!macOk || busy}>{busy ? <Loader2 size={15} className="spin" /> : <PackagePlus size={15} />}Préparer</button></div>
        </form>)}
    </div>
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
      <p className="mute" style={{ fontSize: 12 }}>Le mot de passe reste dans Wazo ; chaque consultation demande ton code et est inscrite au journal.</p>
    </section>
  );
}
