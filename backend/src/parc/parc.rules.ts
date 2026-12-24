// Vue du parc : de l'état lu dans Wazo à une cause lisible. Fonctions pures (test/parc.test.js).
import { deviceInfo } from '../devices/models.catalog';
import type { SyncView } from '../devices/reload-state';

// site : tous les postes d'un même lieu sont tombés ensemble ; off : ce poste seul ;
// borne : la borne répond, pas tous ses comptes ; conf : Wazo n'a pas pu le configurer ;
// ref : réglages envoyés mais pas appliqués. Puis deux états qui ne sont pas des pannes :
// neuf (préparé, jamais branché) et fw (logiciel en retard).
export type Cause = 'site' | 'off' | 'borne' | 'conf' | 'ref' | 'neuf' | 'fw';
export const PANNES: Cause[] = ['site', 'off', 'borne', 'conf', 'ref'];

export type FleetLine = { ext: string; who: string; name: string | null; state: string | undefined };
export type FleetDevice = {
  id: string; clientId: string; model: string; mac: string; ip: string; version: string; plugin: string;
  borne: boolean; configured: boolean; fresh: boolean; lines: FleetLine[];
};
export type Verdict = { cause: Cause | null; place: string | null; downLines: FleetLine[]; fw: string | null };

const IDLE = ['Not in use', 'Unavailable', 'Invalid', 'Unknown'];
export const lineUp = (l: FleetLine) => !!l.state && l.state !== 'Unavailable' && l.state !== 'Invalid';
export const lineBusy = (l: FleetLine) => !!l.state && !IDLE.includes(l.state);
export const isBusy = (d: FleetDevice) => d.lines.some(lineBusy);
export const isDown = (d: FleetDevice) => !d.lines.some(lineUp);
// Un poste que Wazo a configuré et qui s'est déjà présenté : le seul dont l'absence veut dire quelque chose.
const live = (d: FleetDevice) => d.configured && !d.fresh;

// Postes d'un client, à partir des listes de confd. Un équipement sans ligne n'est pas en service : ignoré.
export function toDevices(clientId: string, devices: any[], lines: any[], states: Map<string, string>): FleetDevice[] {
  const by = new Map<string, FleetLine[]>();
  for (const l of lines) {
    if (!l.device_id) continue;
    const u = l.users?.[0], name = l.endpoint_sip?.name ?? null;
    const row = { ext: String(l.extensions?.[0]?.exten ?? ''), who: u ? `${u.firstname ?? ''} ${u.lastname ?? ''}`.trim() : 'Ligne libre', name, state: name ? states.get(name) : undefined };
    by.set(l.device_id, [...(by.get(l.device_id) ?? []), row]);
  }
  return devices.filter((d) => by.has(d.id)).map((d) => ({
    id: d.id, clientId, model: `${d.vendor ?? ''} ${d.model ?? ''}`.trim() || d.description || 'Modèle inconnu', mac: d.mac ?? '', ip: d.ip ?? '', version: d.version ?? '', plugin: d.plugin ?? '',
    borne: deviceInfo(d).role === 'borne', configured: !d.status || d.status === 'configured', fresh: !d.ip && !d.vendor && !d.model,
    lines: by.get(d.id)!.sort((a, b) => a.ext.localeCompare(b.ext, 'fr', { numeric: true })),
  }));
}

// Lieux tombés d'un bloc : au moins deux postes, tous muets, derrière la même adresse
// (deux sites d'un client ont deux adresses), ou à défaut chez le même client.
export function deadPlaces(devs: FleetDevice[]): Map<string, string> {
  const out = new Map<string, string>();
  const mark = (key: string, l: FleetDevice[]) => { if (l.length > 1 && l.every(isDown)) for (const d of l) if (!out.has(d.id)) out.set(d.id, key); };
  const group = (k: (d: FleetDevice) => string | null) => { const m = new Map<string, FleetDevice[]>(); for (const d of devs) { const x = live(d) ? k(d) : null; if (x) m.set(x, [...(m.get(x) ?? []), d]); } return m; };
  for (const [k, l] of group((d) => d.clientId)) mark(k, l);
  for (const [k, l] of group((d) => (d.ip ? `${d.clientId}|${d.ip}` : null))) mark(k, l);
  return out;
}

// Logiciel en retard : seulement quand la version plus récente est installée dans Wazo, donc
// quand le poste la prendra vraiment en relisant sa configuration. Chez Yealink, le premier
// nombre de la version désigne le matériel : il suffit à trouver le bon paquet.
const VER = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/;
const cmp = (a: number[], b: number[]) => { for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
const parts = (v: string) => { const m = VER.exec(String(v ?? '').trim()); return m ? m.slice(1).map(Number) : null; };
export type Pkgs = Record<string, { version?: string }>;
export function newerFirmware(d: Pick<FleetDevice, 'model' | 'version'>, pkgs: Pkgs | null | undefined): string | null {
  const cur = /^yealink/i.test(d.model) ? parts(d.version) : null;
  if (!cur || !pkgs) return null;
  let best: number[] | null = null;
  for (const [id, p] of Object.entries(pkgs)) {
    const v = /ddphone/i.test(id) ? null : parts(p?.version ?? ''); // variante du même matériel, avec sa propre version
    if (v && v[0] === cur[0] && (!best || cmp(v, best) > 0)) best = v;
  }
  return best && cmp(best, cur) > 0 ? best.join('.') : null;
}

export function judge(d: FleetDevice, place: string | null, sync: SyncView, fw: string | null): Verdict {
  const down = d.lines.filter((l) => !lineUp(l));
  const cause: Cause | null = d.fresh ? 'neuf' : !d.configured ? 'conf' : place ? 'site' : isDown(d) ? 'off' : down.length ? 'borne'
    : sync === 'echec' || sync === 'pas_recharge' ? 'ref' : fw ? 'fw' : null;
  return { cause, place, downLines: down, fw };
}

// Presque tout le parc muet chez plusieurs clients : la panne est de notre côté, pas chez eux.
export function looksGlobal(devs: FleetDevice[]): boolean {
  const l = devs.filter(live), down = l.filter(isDown);
  return new Set(down.map((d) => d.clientId)).size >= 3 && down.length >= l.length * 0.8;
}
