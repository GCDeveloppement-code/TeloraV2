// État de rechargement d'un poste après un envoi. Un poste qui relit sa configuration
// redemande son fichier de provisioning : nginx (deploy/nginx-prov.conf) le signale à
// Telora, qui note la date dans DeviceSync.lastFetchAt.
import { MIN, num } from '../settings/store';

export const reloadDelayMs = () => num('phones.reloadMinutes') * MIN;
const TOLERANCE_MS = 5_000; // le poste peut relire avant que la date d'envoi soit écrite

export type SyncRow = { state: string; at?: Date | string | null; lastFetchAt?: Date | string | null } | null | undefined;
export type SyncView = 'aucun' | 'echec' | 'envoye' | 'recharge' | 'pas_recharge';

const ms = (d?: Date | string | null) => (d ? new Date(d).getTime() : null);

export function reloadView(s: SyncRow, now = Date.now()): SyncView {
  if (!s) return 'aucun';
  if (s.state === 'echec') return 'echec';
  if (s.state !== 'envoye') return 'aucun';
  const at = ms(s.at), f = ms(s.lastFetchAt);
  if (at === null) return 'envoye';
  if (f !== null && f >= at - TOLERANCE_MS) return 'recharge';
  return now - at > reloadDelayMs() ? 'pas_recharge' : 'envoye';
}

// Adresse demandée par le poste -> adresse MAC. Yealink et Fanvil : <mac>.cfg,
// Grandstream : cfg<mac>.xml. Les fichiers communs (y000000000000.cfg...) n'en sont pas.
export function macOfUri(uri: string): string | null {
  const path = String(uri ?? '').split('?')[0];
  const m = /\/(?:cfg)?([0-9a-fA-F]{12})\.(?:cfg|xml)$/.exec(path);
  if (!m || /^0+$/.test(m[1])) return null;
  return m[1].toLowerCase().replace(/(..)(?=.)/g, '$1:');
}
