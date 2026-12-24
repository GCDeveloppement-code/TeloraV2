'use client';
// Numéros à risque (surtaxés, international hors Europe) : la part GC de la
// protection contre la fraude, au même endroit que les droits d'appel. Écrit
// en direct dans Wazo par /clients/:id/raccordement/autorisations.
import { ask } from '@/components/Ask';
import './raccordement.css';
import { useCallback, useEffect, useState } from 'react';
import { Loader2, Lock, ShieldAlert } from '@/components/icons';
import { api } from '@/lib/api';
import { Q, Sw } from './rk-ui';

const KINDS = [['premium', 'Numéros surtaxés'], ['world', 'International hors Europe']] as const;

export function RiskAllow({ id, say }: { id: string; say: (t: string) => void }) {
  const base = `/clients/${id}/raccordement`;
  const [allow, setAllow] = useState<Record<string, { by: string; at: string; reason: string } | null> | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [why, setWhy] = useState<{ kind: string; text: string } | null>(null);
  const load = useCallback(() => api<any>(base).then((r) => { setAllow(r.allow); setErr(''); }).catch((e) => setErr(e.message)), [base]);
  useEffect(() => { load(); }, [load]);

  async function put(k: string, l: string, enabled: boolean, reason?: string) {
    setBusy(k);
    try { const r = await api<any>(`${base}/autorisations/${k}`, { method: 'PUT', body: enabled ? { enabled, reason } : { enabled } }); if (r?.allow) setAllow(r.allow); else await load(); say(enabled ? `${l} : autorisé` : `${l} : bloqué`); setWhy(null); }
    catch (e: any) { say(`Échec : ${e.message}`); }
    setBusy('');
  }

  return (
    <section className="rsk internal" aria-labelledby="rsk-h">
      <h3 aria-level={2} className="sub3" id="rsk-h" style={{ marginTop: 0 }}><Lock size={14} />Numéros à risque<span className="rsk-gc">Équipes GC</span><Q t="Bloqués par défaut contre la fraude, pour tous les postes du client. Chaque activation est tracée avec sa raison." /></h3>
      {err && <p className="err">{err}</p>}
      {!allow && !err && <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture dans Wazo…</p>}
      {allow && (
        <div className="rk-allow">
          {KINDS.map(([k, l]) => {
            const a = allow[k];
            return (<div key={k}>
              <div className={`node t-sec permN ${a ? 'on' : ''}`}><span className="ni"><ShieldAlert size={15} /></span>
                <span className="nt"><b>{l}</b><small>{a ? `Autorisé par ${a.by}, ${new Date(a.at).toLocaleDateString('fr-FR')}` : 'Bloqué'}</small></span>{a && <Q t={a.reason} />}
                <Sw on={!!a || why?.kind === k} label={l} disabled={!!busy} set={async (v) => {
                  if (v) setWhy({ kind: k, text: '' });
                  else if (why?.kind === k) setWhy(null);
                  else if (await ask({ title: `Bloquer à nouveau : ${l} ?`, text: 'Les motifs concernés seront retirés des sorties.', ok: 'Bloquer' })) put(k, l, false);
                }} /></div>
              {why?.kind === k && !a && (
                <div className="rk-why"><input className="in" autoFocus value={why.text} onChange={(e) => setWhy({ kind: k, text: e.target.value })} placeholder="Raison (10 caractères au moins)" aria-label="Raison de l’autorisation" maxLength={300} />
                  <button className="btn pri sm2" disabled={why.text.trim().length < 10 || !!busy} onClick={() => put(k, l, true, why.text.trim())}>Autoriser</button></div>)}
            </div>);
          })}
        </div>)}
      <h3 aria-level={2} className="sub3">Droits par poste</h3>
    </section>
  );
}
