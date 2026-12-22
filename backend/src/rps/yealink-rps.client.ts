import { randomBytes } from 'node:crypto';
import { stored } from '../settings/store';

// Client de l'API YMCS v2 de Yealink (RPS). Authentification OAuth2 « client_credentials » :
//   POST /v2/token  (Authorization: Basic base64(clientId:clientSecret)) -> jeton valable 24 h,
//   puis chaque appel : Authorization: Bearer <jeton> + en-têtes timestamp (ms) et nonce.
// Le jeton reste en mémoire (jamais en base, jamais journalisé). Les erreurs remontent en français
// avec le code et le message de Yealink, jamais les clés ni le jeton.

export class RpsError extends Error {
  constructor(message: string, public code?: string) { super(message); }
}

export interface RpsConfig { host: string; keyId: string; keySecret: string }
export interface RpsDevice { id: string; mac: string; sn?: string; uniqueServerUrl?: string; remark?: string }

// Lecture au moment de l'appel : page Admin, sinon variables d'environnement du conteneur.
export function rpsConfig(): RpsConfig | null {
  const domain = (stored<string>('rps.domain') ?? process.env.RPS_DOMAINE ?? '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const keyId = (stored<string>('rps.keyId') ?? process.env.RPS_AccessKey_ID ?? '').trim();
  const keySecret = (stored<string>('rps.keySecret') ?? process.env.RPS_AccessKey_Secret ?? '').trim();
  if (!domain || !keyId || !keySecret) return null;
  return { host: `https://${domain}`, keyId, keySecret };
}

const ALPHA = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const nonce = () => Array.from(randomBytes(24), (b) => ALPHA[b % ALPHA.length]).join(''); // 24 caractères (limite 32)

// Messages lisibles par code métier Yealink.
const FR: Record<string, string> = {
  '800001': 'Adresse MAC invalide',
  '800002': 'Numéro de série invalide',
  '800003': 'Poste déjà enregistré',
  '800004': 'MAC déjà enregistrée dans un autre compte Yealink',
  '800005': 'Type d’appareil non accepté',
  '800007': 'Format de paramètre invalide',
  '800008': 'Données trop longues',
  '900429': 'Trop de requêtes, réessayer dans une minute',
};
const clip = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);

// Jetons en mémoire, par domaine et clé. Renouvelés un peu avant l'expiration.
const tokens = new Map<string, { token: string; exp: number }>();
export const resetRpsTokens = () => tokens.clear();

export class YealinkRps {
  constructor(private cfg: RpsConfig) {}

  // Format interne (clé en base, préfixes OUI) : 12 caractères hexadécimaux en majuscules.
  static mac = (m: string) => m.toLowerCase().replace(/[^0-9a-f]/g, '').toUpperCase();
  // Format envoyé à Yealink : 12 caractères sans séparateur, comme dans la doc (001565bbb1a9).
  static wire = (m: string) => YealinkRps.mac(m).toLowerCase();

  private heads = (auth: string) => ({ Authorization: auth, timestamp: String(Date.now()), nonce: nonce(), Accept: 'application/json', 'Content-Type': 'application/json' });
  private key = () => `${this.cfg.host}|${this.cfg.keyId}`;

  private async raw(method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; j: any }> {
    let res: Response;
    try {
      res = await fetch(`${this.cfg.host}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    } catch (e) { throw new RpsError(`RPS injoignable (${(e as Error).name === 'TimeoutError' ? 'délai dépassé' : 'erreur réseau'})`); }
    return { status: res.status, j: await res.json().catch(() => null) };
  }

  private fail(status: number, j: any): RpsError {
    const code = String(j?.code ?? '') || undefined;
    const known = code ? FR[code] : undefined;
    const base = known ?? (status === 429 ? FR['900429'] : status === 401 ? 'Accès refusé par Yealink (clés invalides ?)' : status === 403 ? 'Action non autorisée par Yealink' : 'Erreur Yealink');
    const detail = [code ? `code ${clip(code, 12)}` : `HTTP ${status}`, j?.message ? clip(j.message, 120) : ''].filter(Boolean).join(' : ');
    return new RpsError(`RPS : ${base} (${detail})`, code ?? String(status));
  }

  private async token(force = false): Promise<string> {
    const c = tokens.get(this.key());
    if (!force && c && c.exp > Date.now()) return c.token;
    const basic = Buffer.from(`${this.cfg.keyId}:${this.cfg.keySecret}`).toString('base64');
    const { status, j } = await this.raw('POST', '/v2/token', this.heads(`Basic ${basic}`), { grant_type: 'client_credentials' });
    if (status !== 200 || !j?.access_token) throw this.fail(status, j);
    const ttl = Math.max(60, Number(j.expires_in) || 3600);
    tokens.set(this.key(), { token: String(j.access_token), exp: Date.now() + (ttl > 600 ? ttl - 300 : ttl / 2) * 1000 });
    return String(j.access_token);
  }

  private async call<T = any>(method: 'POST' | 'PATCH', path: string, body?: unknown): Promise<T> {
    for (let essai = 0; ; essai++) {
      const t = await this.token(essai > 0);
      const { status, j } = await this.raw(method, path, this.heads(`Bearer ${t}`), body);
      if (status === 401 && essai === 0) { tokens.delete(this.key()); continue; }
      if (status >= 400) throw this.fail(status, j);
      return j as T;
    }
  }

  // Test de la liaison (page Admin) : un jeton neuf prouve le domaine et les clés.
  async check() { await this.token(true); }

  // Recherche exacte par MAC (le filtre de Yealink est approximatif, on recoupe).
  async find(mac: string): Promise<RpsDevice | null> {
    const r = await this.call<any>('POST', '/v2/rps/listDevices', { skip: 0, limit: 20, autoCount: false, filter: { mac: YealinkRps.wire(mac) } });
    return (r?.data ?? []).find((d: any) => YealinkRps.mac(String(d.mac ?? '')) === YealinkRps.mac(mac)) ?? null;
  }
  async add(mac: string, sn: string, url: string, remark: string) {
    return this.call('POST', '/v2/rps/devices', { mac: YealinkRps.wire(mac), sn, uniqueServerUrl: url, remark: clip(remark, 256) });
  }
  // Sans numéro de série : exige une permission spéciale de Yealink. Réponse groupée (200 même en échec).
  async addByMac(mac: string, url: string, remark: string) {
    const r = await this.call<any>('POST', '/v2/rps/addDevicesByMac', [{ mac: YealinkRps.wire(mac), uniqueServerUrl: url, remark: clip(remark, 256) }]);
    if (r && Number(r.failureCount) > 0) throw new RpsError(`RPS : ${clip(r.errors?.[0]?.errorInfo ?? 'ajout refusé', 120)}`, 'addByMac');
    return r;
  }
  async patch(deviceId: string, b: { uniqueServerUrl?: string; remark?: string }) {
    return this.call('PATCH', `/v2/rps/devices/${encodeURIComponent(deviceId)}`, { ...b, ...(b.remark ? { remark: clip(b.remark, 256) } : {}) });
  }
  async remove(mac: string) {
    const r = await this.call<any>('POST', '/v2/rps/delDevices', { deviceIds: [YealinkRps.wire(mac)], deviceIdType: 'mac' });
    if (r && Number(r.failureCount) > 0) throw new RpsError(`RPS : suppression refusée (${clip(r.errors?.[0]?.msg ?? 'inconnu', 120)})`, 'del');
    return r;
  }
}
