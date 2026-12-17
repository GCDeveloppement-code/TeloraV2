import { createHash, createHmac, randomUUID } from 'node:crypto';

// Client de l'API ouverte Yealink (RPS / YMCS). Signature « X-Ca » :
//   stringToSign = METHODE \n  En-têtes triés (Nom:valeur\n chacun)  API_URI [\n requête triée]
//   X-Ca-Signature = base64( HMAC-SHA256(AccessKeySecret, stringToSign) )
// Les clés ne sont jamais journalisées ni renvoyées : seules les erreurs « métier »
// de Yealink (message, code) remontent, jamais les en-têtes.

export class RpsError extends Error {}

export interface RpsConfig { host: string; keyId: string; keySecret: string }

// Lecture de la configuration au moment de l'appel (variables d'environnement du conteneur).
export function rpsConfig(): RpsConfig | null {
  const domain = (process.env.RPS_DOMAINE ?? '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const keyId = (process.env.RPS_AccessKey_ID ?? '').trim();
  const keySecret = (process.env.RPS_AccessKey_Secret ?? '').trim();
  if (!domain || !keyId || !keySecret) return null;
  return { host: `https://${domain}`, keyId, keySecret };
}

const b64md5 = (b: string) => createHash('md5').update(b, 'utf8').digest('base64');

// Calcule les en-têtes signés. Exporté pour pouvoir vérifier la signature sans appel réseau.
export function sign(cfg: Pick<RpsConfig, 'keyId' | 'keySecret'>, method: 'GET' | 'POST', uri: string, opts: { body?: string; query?: Record<string, string>; ts?: string; nonce?: string } = {}) {
  const ts = opts.ts ?? String(Date.now());
  const nonce = opts.nonce ?? randomUUID();
  const md5 = opts.body !== undefined && opts.body !== '' ? b64md5(opts.body) : undefined;
  // En-têtes signés, par ordre alphabétique.
  const h: [string, string][] = [['X-Ca-Key', cfg.keyId], ['X-Ca-Nonce', nonce], ['X-Ca-Timestamp', ts]];
  if (md5) h.unshift(['Content-MD5', md5]);
  let s = `${method}\n${h.map(([k, v]) => `${k}:${v}\n`).join('')}${uri}`;
  const q = opts.query ? Object.keys(opts.query).sort().map((k) => (opts.query![k] === '' ? k : `${k}=${opts.query![k]}`)).join('&') : '';
  if (q) s += `\n${q}`;
  const signature = createHmac('sha256', cfg.keySecret).update(s, 'utf8').digest('base64');
  return { headers: Object.fromEntries([...h, ['X-Ca-Signature', signature]]) as Record<string, string>, stringToSign: s };
}

export class YealinkRps {
  constructor(private cfg: RpsConfig) {}

  private async call<T>(method: 'GET' | 'POST', uri: string, o: { body?: unknown; query?: Record<string, string> } = {}): Promise<T> {
    const body = o.body !== undefined ? JSON.stringify(o.body) : undefined;
    const { headers } = sign(this.cfg, method, uri, { body, query: o.query });
    const qs = o.query ? `?${new URLSearchParams(o.query).toString()}` : '';
    let res: Response;
    try {
      res = await fetch(`${this.cfg.host}/${uri}${qs}`, {
        method, body, redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { ...headers, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json;charset=UTF-8' } : {}) },
      });
    } catch (e) { throw new RpsError(`RPS injoignable (${(e as Error).name === 'TimeoutError' ? 'délai dépassé' : 'erreur réseau'})`); }
    const j: any = await res.json().catch(() => null);
    if (!res.ok || !j || (typeof j.ret === 'number' && j.ret < 0) || j.error) {
      const m = j?.error?.msg ? String(j.error.msg).slice(0, 160) : `HTTP ${res.status}`;
      throw new RpsError(`RPS : ${m}${j?.error?.errorCode ? ` (${String(j.error.errorCode).slice(0, 20)})` : ''}`);
    }
    return j.data as T;
  }

  // Yealink attend l'adresse MAC en 12 caractères hexadécimaux, sans séparateur.
  static mac = (m: string) => m.toLowerCase().replace(/[^0-9a-f]/g, '').toUpperCase();

  async checkMac(mac: string) { return this.call<{ existed: boolean; self: boolean | null }>('GET', 'api/open/v1/device/checkMac', { query: { mac: YealinkRps.mac(mac) } }); }
  async add(mac: string, url: string, remark: string) { return this.call('POST', 'api/open/v1/device/add', { body: { macs: [YealinkRps.mac(mac)], uniqueServerUrl: url, remark: remark.slice(0, 256) } }); }
  async remove(mac: string) { return this.call('POST', 'api/open/v1/device/delete', { body: { macs: [YealinkRps.mac(mac)] } }); }
}
