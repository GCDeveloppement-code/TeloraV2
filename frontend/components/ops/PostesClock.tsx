'use client';
// Heure des postes : fuseau du client (Europe/Paris par défaut), appliqué par Telora
// à chaque téléphone avec l'heure d'été et un serveur de temps. Rattrapage des postes
// déjà installés en un clic ; la nuit, Telora corrige seul ceux qui ont dérivé.
// Interface sans texte d'aide permanent : les explications sont dans l'infobulle « ? ».
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleHelp, Clock, Loader2, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';

interface Summary { zone: string; label: string; utc: string; dst: string; ntp: string; zones: { id: string; l: string }[] }
interface Applied { zone: string; postes: number; corriges: number; dejaBons: number; echecs: number }
interface DevClock { zone: string; label: string; utc: string; dst: string; ntp: string; applied: boolean; how: string }

const result = (r: Applied) => r.postes === 0 ? 'Aucun poste à régler'
  : `${r.postes} poste${r.postes > 1 ? 's' : ''} à l’heure${r.echecs ? `, ${r.echecs} en échec` : ''}`;

function Help({ text }: { text: string }) {
  return <span className="mute" title={text} aria-label={text} role="img" style={{ display: 'inline-flex', cursor: 'help', verticalAlign: 'middle' }}><CircleHelp size={14} /></span>;
}

export function ClockCard({ id, say, onDone }: { id: string; say: (t: string) => void; onDone?: () => void }) {
  const [s, setS] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Summary>(`/clients/${id}/devices/clock`).then(setS).catch(() => setS(null)); }, [id]);
  if (!s) return null;

  async function run(zone?: string) {
    if (!window.confirm(zone ? `Passer les postes en « ${s!.zones.find((z) => z.id === zone)?.l} » ?` : 'Remettre tous les postes à l’heure ?')) return;
    setBusy(true);
    try {
      const r = await api<Applied>(`/clients/${id}/devices/clock${zone ? '' : '/apply'}`, zone ? { method: 'PUT', body: { zone } } : { method: 'POST', body: {} });
      say(result(r));
      setS(await api<Summary>(`/clients/${id}/devices/clock`)); onDone?.();
    } catch (err: any) { say(err.message); }
    setBusy(false);
  }

  return (
    <div className="pvc">
      <div className="pvl">
        <span className="ni"><Clock size={16} /></span>
        <div className="pvlt"><b>Heure des postes <Help text={`${s.utc}, ${s.dst}. Serveur de temps ${s.ntp}. Posé sur chaque poste préparé ou attribué ; corrigé automatiquement la nuit. Le bouton resynchronise tous les postes (un appel en cours peut être coupé).`} /></b>
          <span>{s.label} · <span className="mono">{s.utc}</span></span>
        </div>
        <select className="in" style={{ width: 'auto', maxWidth: 230 }} value={s.zone} disabled={busy} aria-label="Fuseau horaire du client" onChange={(e) => run(e.target.value)}>
          {s.zones.map((z) => <option key={z.id} value={z.id}>{z.l}</option>)}
        </select>
        <button className="btn sm2" disabled={busy} onClick={() => run()}>{busy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}Mettre les postes à l’heure</button>
      </div>
    </div>
  );
}

// Fiche d'un poste : le fuseau appliqué, et s'il est bien posé dans sa configuration.
export function DeviceClock({ id, deviceId }: { id: string; deviceId: string }) {
  const [c, setC] = useState<DevClock | null>(null);
  useEffect(() => { setC(null); api<DevClock>(`/clients/${id}/devices/${deviceId}/clock`).then(setC).catch(() => setC(null)); }, [id, deviceId]);
  if (!c) return null;
  return (
    <section className="dacc">
      <h4><Clock size={15} />Heure du poste <Help text={`${c.dst}. ${c.how}.`} /></h4>
      <div className={`dacs ${c.applied ? 'ok' : 'warn'}`}>{c.applied ? <><CheckCircle2 size={14} />Fuseau appliqué</> : <><AlertTriangle size={14} />Fuseau pas encore appliqué</>}</div>
      <dl className="dl2"><dt>Fuseau</dt><dd>{c.label} <span className="mono">{c.utc}</span></dd>
        <dt>Serveur de temps</dt><dd className="mono">{c.ntp}</dd></dl>
    </section>
  );
}
