import { BadGatewayException, NotFoundException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { Agent, fetch } from 'undici';

// Seul point de contact avec Wazo. Wazo n'est joignable que sur le reseau
// interne du serveur (conteneur Incus), jamais depuis internet. On ne fait
// confiance qu'a SON certificat (epinglage) : pas d'acceptation aveugle.
// Raison donnée par Wazo (confd renvoie ["Input Error - ..."]), pour ne plus deviner.
const why = (txt: string) => {
  try { const j = JSON.parse(txt); const m = Array.isArray(j) ? j.join(' ; ') : j?.message ?? (Array.isArray(j?.reason) ? j.reason.join(' ; ') : ''); return m ? ` : ${String(m).slice(0, 160)}` : ''; }
  catch { return ''; }
};

@Injectable()
export class WazoService {
  private log = new Logger('Wazo');
  private token: { value: string; exp: number } | null = null;
  private dispatcher: Agent;
  private base = (process.env.WAZO_URL ?? 'https://10.77.0.10').replace(/\/$/, '');

  constructor() {
    const caPath = process.env.WAZO_CA_PATH;
    const ca = caPath ? readFileSync(caPath, 'utf8') : undefined;
    this.dispatcher = new Agent({
      connect: {
        ca,
        rejectUnauthorized: true,
        // Le certificat est epingle : seul celui de notre Wazo est accepte. Il
        // porte le nom d'hote du conteneur, pas l'IP, d'ou ce nom attendu.
        // Node refuse checkServerIdentity: undefined (il veut une fonction ou rien) :
        // on n'ajoute chaque option que si elle sert.
        ...(process.env.WAZO_TLS_SERVERNAME
          ? { servername: process.env.WAZO_TLS_SERVERNAME }
          : { checkServerIdentity: () => undefined }),
      },
      connectTimeout: 5000,
      headersTimeout: 15000,
    });
  }

  private async getToken(): Promise<string> {
    if (this.token && this.token.exp > Date.now() + 60_000) return this.token.value;
    const user = process.env.WAZO_USER, pass = process.env.WAZO_PASSWORD;
    if (!user || !pass) throw new ServiceUnavailableException('Wazo non configuré');
    let r;
    try {
      r = await fetch(`${this.base}/api/auth/0.1/token`, {
        method: 'POST', dispatcher: this.dispatcher,
        headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64') },
        body: JSON.stringify({ expiration: 3600 }),
      });
    } catch (e) {
      // Réseau, certificat refusé, Wazo arrêté : on le dit au lieu d'un 500 muet.
      const err = e as Error & { cause?: { code?: string; message?: string } };
      this.log.error(`Jeton Wazo : ${err.message}${err.cause ? ` (${err.cause.code ?? ''} ${err.cause.message ?? ''})` : ''}`);
      throw new ServiceUnavailableException('Wazo injoignable');
    }
    if (!r.ok) { this.log.error(`Jeton Wazo refusé (${r.status})`); throw new ServiceUnavailableException('Wazo injoignable'); }
    const j = (await r.json()) as { data: { token: string } };
    this.token = { value: j.data.token, exp: Date.now() + 3500_000 };
    return this.token.value;
  }

  // Envoi d'une configuration à un poste (synchronize) : signalé à qui écoute (devices/sync-tracker.ts),
  // pour que Telora sache, partout et quel que soit l'écran d'où vient l'envoi, ce qui est parti.
  private syncListeners: ((deviceId: string, tenant: string | undefined, err: string | null) => void)[] = [];
  onDeviceSync(f: (deviceId: string, tenant: string | undefined, err: string | null) => void) { this.syncListeners.push(f); }
  private emitSync(path: string, tenant: string | undefined, err: string | null) {
    const m = /^\/confd\/1\.1\/devices\/([^/?]+)\/synchronize$/.exec(path);
    if (!m) return;
    for (const f of this.syncListeners) { try { f(decodeURIComponent(m[1]), tenant, err); } catch { /* informatif */ } }
  }

  async call<T = any>(method: string, path: string, opts: { tenant?: string; body?: unknown } = {}): Promise<T> {
    if (method !== 'GET' || !path.endsWith('/synchronize')) return this.send<T>(method, path, opts);
    try { const r = await this.send<T>(method, path, opts); this.emitSync(path, opts.tenant, null); return r; }
    catch (e) { this.emitSync(path, opts.tenant, (e as Error).message.slice(0, 160)); throw e; }
  }

  private async send<T = any>(method: string, path: string, opts: { tenant?: string; body?: unknown } = {}): Promise<T> {
    const headers: Record<string, string> = { 'X-Auth-Token': await this.getToken(), Accept: 'application/json' };
    if (opts.tenant) headers['Wazo-Tenant'] = opts.tenant;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    let r;
    try {
      r = await fetch(`${this.base}/api${path}`, { method, headers, dispatcher: this.dispatcher, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
    } catch (e) {
      this.log.error(`${method} ${path} : ${(e as Error).message}`);
      throw new ServiceUnavailableException('Wazo injoignable');
    }
    if (r.status === 401) { this.token = null; }
    if (!r.ok) {
      const txt = await r.text();
      this.log.warn(`${method} ${path} -> ${r.status} ${txt.slice(0, 300)}`);
      // Jamais de 500 muet : l'interface dit clairement que c'est Wazo qui refuse.
      throw new BadGatewayException(`Wazo a refusé la demande (${r.status} sur ${method} ${path.split('?')[0]})${why(txt)}`);
    }
    return (r.status === 204 ? undefined : await r.json()) as T;
  }

  // Envoi d'un fichier (sons, musiques d'attente).
  async raw<T = any>(method: string, path: string, body: Buffer, tenant: string, type = 'application/octet-stream'): Promise<T | undefined> {
    const r = await fetch(`${this.base}/api${path}`, { method, dispatcher: this.dispatcher, body, headers: { 'X-Auth-Token': await this.getToken(), 'Wazo-Tenant': tenant, 'Content-Type': type } })
      .catch((e) => { this.log.error(`${method} ${path} : ${(e as Error).message}`); throw new ServiceUnavailableException('Wazo injoignable, le fichier n’est pas parti'); });
    if (!r.ok) { const txt = await r.text(); this.log.warn(`${method} ${path} -> ${r.status} ${txt.slice(0, 300)}`); throw new BadGatewayException(`Wazo a refusé le fichier (${r.status})${why(txt)}`); }
    return (await r.json().catch(() => undefined)) as T | undefined;
  }

  // Lecture d'un fichier (enregistrements d'appels) : renvoyé tel quel.
  async download(path: string, tenant: string): Promise<{ type: string; body: Buffer }> {
    const r = await fetch(`${this.base}/api${path}`, { method: 'GET', dispatcher: this.dispatcher, headers: { 'X-Auth-Token': await this.getToken(), 'Wazo-Tenant': tenant } });
    if (!r.ok) { this.log.warn(`GET ${path} -> ${r.status}`); throw new BadGatewayException(`Wazo n'a pas fourni le fichier (${r.status})`); }
    return { type: r.headers.get('content-type') ?? 'audio/wav', body: Buffer.from(await r.arrayBuffer()) };
  }

  // wazo-provd (configurations des postes) : il exige son propre type de contenu.
  // tenant : seulement pour la clé de provisioning, propre à chaque client.
  async provd<T = any>(method: string, path: string, body?: unknown, tenant?: string): Promise<T> {
    const type = 'application/vnd.proformatique.provd+json';
    const r = await fetch(`${this.base}/api/provd/0.2${path}`, { method, dispatcher: this.dispatcher, headers: { 'X-Auth-Token': await this.getToken(), Accept: type, ...(tenant ? { 'Wazo-Tenant': tenant } : {}), ...(body !== undefined ? { 'Content-Type': type } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    if (r.status === 404) throw new NotFoundException();
    if (!r.ok) { const txt = await r.text(); this.log.warn(`provd ${method} ${path} -> ${r.status} ${txt.slice(0, 200)}`); throw new BadGatewayException(`Wazo a refusé la demande (${r.status} sur provd ${path.split('?')[0]})`); }
    return (r.status === 204 || r.headers.get('content-length') === '0' ? undefined : await r.json().catch(() => undefined)) as T;
  }

  get<T = any>(path: string, tenant?: string) { return this.call<T>('GET', path, { tenant }); }
  post<T = any>(path: string, body: unknown, tenant?: string) { return this.call<T>('POST', path, { tenant, body }); }
  put<T = any>(path: string, body: unknown, tenant?: string) { return this.call<T>('PUT', path, { tenant, body }); }
  del<T = any>(path: string, tenant?: string) { return this.call<T>('DELETE', path, { tenant }); }

  // Etat d'enregistrement SIP de tous les endpoints, depuis Asterisk (wazo-amid).
  async endpointStates(): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    try {
      const events = await this.post<any[]>('/amid/1.0/action/PJSIPShowEndpoints', {});
      for (const e of events ?? []) if (e.ObjectName) map.set(e.ObjectName, e.DeviceState);
    } catch (e) { this.log.warn('États SIP indisponibles : ' + (e as Error).message); }
    return map;
  }
}
