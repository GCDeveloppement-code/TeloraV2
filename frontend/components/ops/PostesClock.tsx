'use client';
// Heure des postes : France métropolitaine par défaut, posée automatiquement par Telora
// dans la configuration de chaque poste (aucun champ à régler). Cette fiche ne s'affiche
// que pour un fuseau non standard posé par ailleurs.
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleHelp, Clock } from '@/components/icons';
import { api } from '@/lib/api';

interface DevClock { zone: string; label: string; utc: string; dst: string; ntp: string; applied: boolean; how: string }

function Help({ text }: { text: string }) {
  return <span className="mute" title={text} aria-label={text} role="img" style={{ display: 'inline-flex', cursor: 'help', verticalAlign: 'middle' }}><CircleHelp size={14} /></span>;
}

// Fiche d'un poste : le fuseau appliqué, et s'il est bien posé dans sa configuration.
export function DeviceClock({ id, deviceId }: { id: string; deviceId: string }) {
  const [c, setC] = useState<DevClock | null>(null);
  useEffect(() => { setC(null); api<DevClock>(`/clients/${id}/devices/${deviceId}/clock`).then(setC).catch(() => setC(null)); }, [id, deviceId]);
  if (!c || c.zone === 'Europe/Paris') return null;
  return (
    <section className="dacc">
      <h4 aria-level={3}><Clock size={15} />Heure du poste <Help text={`${c.dst}. ${c.how}.`} /></h4>
      <div className={`dacs ${c.applied ? 'ok' : 'warn'}`}>{c.applied ? <><CheckCircle2 size={14} />Fuseau appliqué</> : <><AlertTriangle size={14} />Fuseau pas encore appliqué</>}</div>
      <dl className="dl2"><dt>Fuseau</dt><dd>{c.label} <span className="mono">{c.utc}</span></dd>
        <dt>Serveur de temps</dt><dd className="mono">{c.ntp}</dd></dl>
    </section>
  );
}
