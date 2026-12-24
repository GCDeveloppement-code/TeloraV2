'use client';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, Satellite, TriangleAlert } from '@/components/icons';
import { api } from '@/lib/api';

type Rps = { state: 'EN_COURS' | 'OK' | 'ERREUR' | 'NON_CONCERNE'; error: string | null; at: string | null; configured: boolean; sn: string | null };

// État d'enregistrement du poste dans le RPS Yealink, et renvoi manuel.
export function RpsState({ id, deviceId, say }: { id: string; deviceId: string; say: (t: string) => void }) {
  const [st, setSt] = useState<Rps | null>(null);
  const [busy, setBusy] = useState(false);
  const [sn, setSn] = useState('');
  const base = `/clients/${id}/rps/${deviceId}`;
  const load = useCallback(() => api<Rps>(base).then(setSt).catch(() => setSt(null)), [base]);
  useEffect(() => { setSt(null); load(); }, [load]);
  // Tant que l'envoi est en cours, on relit l'état.
  useEffect(() => { if (st?.state !== 'EN_COURS') return; const t = setTimeout(load, 2500); return () => clearTimeout(t); }, [st, load]);
  async function resend() {
    setBusy(true);
    try { const r = await api<Rps>(`${base}/resend`, { method: 'POST', body: sn.trim() ? { sn: sn.trim() } : {} }); setSt(r); if (r.sn) setSn(''); say(r.state === 'OK' ? 'Poste renvoyé au RPS' : r.error ?? 'Échec de l’envoi au RPS'); }
    catch (e: any) { say(e.message); }
    setBusy(false);
  }
  if (!st || st.state === 'NON_CONCERNE') return null;
  const Icon = st.state === 'OK' ? CheckCircle2 : st.state === 'EN_COURS' ? Loader2 : TriangleAlert;
  return (
    <section className="dacc">
      <h4 aria-level={3}><Satellite size={15} />RPS</h4>
      <div className={`dacs ${st.state === 'OK' ? 'ok' : 'warn'}`}>
        <Icon size={14} className={st.state === 'EN_COURS' ? 'spin' : undefined} />
        {st.state === 'OK' ? 'Enregistré' : st.state === 'EN_COURS' ? 'Envoi en cours' : st.error ?? 'Erreur'}
      </div>
      {!st.sn && st.configured && (
        <label className="fl"><span>Numéro de série</span><input className="in mono" value={sn} onChange={(e) => setSn(e.target.value)} maxLength={64} /></label>
      )}
      <div className="dacb">
        <button className="btn ghost sm2" disabled={busy || st.state === 'EN_COURS' || !st.configured} onClick={resend}>
          {busy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}{!st.sn && sn.trim() ? 'Enregistrer et renvoyer' : 'Renvoyer au RPS'}
        </button>
      </div>
    </section>
  );
}
