'use client';
// États communs d'un poste, affichés partout de la même façon (liste, fiche poste, borne, vue d'ensemble).
// Ligne SIP : enregistrée ou non (Asterisk). Configuration : prévue cette nuit, envoyée, appliquée
// (le poste a relu son fichier après l'envoi), pas rechargée (3 min sans relecture) ou en échec.
import { AlertTriangle, CheckCircle2, Loader2, Moon, XCircle } from '@/components/icons';
import './config-state.css';

export type Sync = { state: string; at: number | null; fetchedAt: number | null; err: string | null };
type Tone = 'ok' | 'warn' | 'bad' | 'run' | 'idle';
const S: Record<string, { l: string; short: string; t: Tone }> = {
  attente: { l: 'Envoi prévu cette nuit', short: 'Cette nuit', t: 'idle' },
  envoye: { l: 'Envoyé, en attente du poste', short: 'Envoi…', t: 'run' },
  recharge: { l: 'Configuration appliquée', short: 'Appliqué', t: 'ok' },
  pas_recharge: { l: 'Envoyé, pas rechargé par le poste', short: 'Pas rechargé', t: 'warn' },
  echec: { l: 'Échec de l’envoi', short: 'Échec', t: 'bad' },
};
const hm = (t: number | null) => (t ? new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
const day = (t: number | null) => {
  if (!t) return '';
  const d = new Date(t), now = new Date();
  return d.toDateString() === now.toDateString() ? hm(t) : `${d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} ${hm(t)}`;
};
const Ico = ({ t }: { t: Tone }) => t === 'ok' ? <CheckCircle2 size={13} /> : t === 'bad' ? <XCircle size={13} /> : t === 'warn' ? <AlertTriangle size={13} /> : t === 'run' ? <Loader2 size={13} className="spin" /> : <Moon size={13} />;

export const syncNeedsWatch = (s?: Sync | null) => s?.state === 'envoye';
export const syncIsProblem = (s?: Sync | null) => s?.state === 'pas_recharge' || s?.state === 'echec';

// Pastille compacte pour la liste : rien quand tout est à jour ou que rien n'a été envoyé.
export function SyncMark({ s }: { s?: Sync | null }) {
  const m = s && S[s.state];
  if (!m || m.t === 'ok') return null;
  return <span className={`cfs mini ${m.t}`} title={m.l}><Ico t={m.t} /></span>;
}

// Pastille complète pour la fiche.
export function SyncChip({ s }: { s?: Sync | null }) {
  const m = s && S[s.state];
  if (!m) return <span className="cfs idle" title="Aucun envoi suivi depuis la mise en place du suivi">Config : pas d’envoi suivi</span>;
  const when = s!.state === 'recharge' ? day(s!.fetchedAt) : s!.state === 'attente' ? '' : day(s!.at);
  return <span className={`cfs ${m.t}`} title={s!.err ?? undefined}><Ico t={m.t} />{m.short}{when && <small>{when}</small>}</span>;
}

// Frise envoyé → relu, sous les actions de la fiche : elle reste affichée, contrairement aux messages.
export function SyncTrail({ s }: { s?: Sync | null }) {
  if (!s || s.state === 'aucun') return s?.fetchedAt ? <p className="cft"><span>Dernière relecture de sa configuration : <b>{day(s.fetchedAt)}</b></span></p> : null;
  const m = S[s.state];
  const steps: { l: string; t: Tone; on: boolean }[] = s.state === 'attente'
    ? [{ l: 'Prévu cette nuit', t: 'idle', on: true }]
    : [
      { l: `Envoyé ${day(s.at)}`, t: s.state === 'echec' ? 'bad' : 'ok', on: true },
      s.state === 'echec' ? { l: 'Wazo a refusé', t: 'bad', on: true }
        : s.state === 'recharge' ? { l: `Relu par le poste ${day(s.fetchedAt)}`, t: 'ok', on: true }
        : s.state === 'pas_recharge' ? { l: 'Pas relu par le poste', t: 'warn', on: true }
        : { l: 'En attente du poste', t: 'run', on: true },
    ];
  return (
    <div className={`cft ${m?.t ?? ''}`} role="status" aria-live="polite">
      {steps.map((x, i) => <span key={i} className={`cfstep ${x.t}`}><Ico t={x.t} />{x.l}</span>)}
      {s.state === 'pas_recharge' && <small>Le poste est peut-être éteint ou hors réseau. « Resynchroniser » le relance.</small>}
      {s.state === 'echec' && s.err && <small>{s.err}</small>}
    </div>
  );
}
