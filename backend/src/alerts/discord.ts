// Alertes vers Discord : un webhook par salon, réglé dans Admin, Liaisons (chiffré en base).
// Un envoi ne bloque jamais Telora et ne lève jamais d'erreur chez l'appelant.
// L'adresse d'un webhook contient son jeton : elle n'est jamais écrite dans un journal.
import { Logger } from '@nestjs/common';
import { stored } from '../settings/store';

export type Room = 'security' | 'infra';
export const ROOMS: [Room, string][] = [['security', 'sécurité'], ['infra', 'infra']];
// Seulement chez Discord : une adresse libre ferait appeler n'importe quel serveur par Telora.
export const WEBHOOK_RE = /^https:\/\/discord(?:app)?\.com\/api\/webhooks\/\d{15,25}\/[\w-]{50,100}$/;
export const webhook = (r: Room) => stored<string>(`discord.${r}`);

const log = new Logger('Discord');
const site = () => (process.env.APP_ORIGIN ?? '').replace(/^https?:\/\//, '') || 'Telora';
// Une partie du texte vient de l'extérieur (adresse saisie à la connexion) : ni lien, ni mise en forme.
// eslint-disable-next-line no-control-regex
export const plain = (v: unknown, max = 120) => String(v ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, max).replace(/:\/\//g, ': //').replace(/[\\*_`~|<>[\]()#]/g, '\\$&');

// Envoi réel. Rend null si Discord a accepté, sinon la raison.
export async function post(url: string, content: string): Promise<string | null> {
  try {
    const r = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: content.slice(0, 1900), allowed_mentions: { parse: [] } }),
    });
    return r.ok ? null : r.status === 401 || r.status === 404 ? 'webhook supprimé ou adresse fausse' : r.status === 429 ? 'trop de messages, réessaie dans une minute' : `refus de Discord (${r.status})`;
  } catch { return 'Discord injoignable'; }
}

// Une attaque ne doit pas noyer le salon : même alerte une fois par 10 min, 15 messages par salon et par 10 min.
const WINDOW = 10 * 60_000, MAX = 15;
const seen = new Map<string, number>();
const sent: Record<Room, number[]> = { security: [], infra: [] };
export const resetAlerts = () => { seen.clear(); sent.security = []; sent.infra = []; };

// Rend vrai si Discord a reçu le message.
export async function alert(room: Room, tag: string, text: string, opt: { once?: string; url?: string } = {}): Promise<boolean> {
  const url = opt.url ?? webhook(room); if (!url) return false;
  const now = Date.now();
  if (opt.once) {
    for (const [k, t] of seen) if (now - t > WINDOW) seen.delete(k);
    if (seen.has(opt.once)) return false;
  }
  const recent = (sent[room] = sent[room].filter((t) => now - t < WINDOW));
  if (recent.length > MAX) return false;
  if (opt.once) seen.set(opt.once, now);
  recent.push(now);
  const err = await post(url, recent.length > MAX ? `[ALERTES EN PAUSE] Trop d’alertes en 10 min, la suite est dans Admin, Journal - ${site()}` : `[${tag}] ${text} - ${site()}`);
  if (err) log.warn(`Alerte ${room} non envoyée : ${err}`);
  return !err;
}
