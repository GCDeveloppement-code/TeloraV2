// Mesures écrites chaque minute par l'hôte (deploy/telora-charge.py). Telora les lit, rien de plus.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

type N = number | null | undefined;
export type HostLoad = {
  vu: string;
  machine: { coeurs?: N; cpu?: N; attente?: N; vole?: N; mem?: N; memTotal?: N; swap?: N; swapTotal?: N; disque?: N; disqueTotal?: N; inodes?: N; suivi?: N; suiviMax?: N; rx?: N; tx?: N; debitMax?: N; jetes?: N; tues?: N };
  wazo: { canaux?: N; appels?: N; perte?: N; gigue?: N; mauvais?: N; trunks?: N; trunksOk?: N; fichiers?: N; fichiersMax?: N; mem?: N; cpu?: N; relances?: N; udpPerdus?: N; arretes: string[] } | null;
  telora: { mem?: N; cpu?: N; relances?: N; arretes: string[] } | null;
  certificat: number | null; sauvegarde: number | null;
};
export async function hostLoad(): Promise<HostLoad | null> {
  try { const h = JSON.parse(await readFile(join(process.env.TELORA_CHARGE_DIR ?? '/run/charge', 'etat.json'), 'utf8')); return h?.vu && h.machine ? h : null; } catch { return null; }
}
export const FRESH = 4 * 60_000; // l'hôte passe chaque minute
export const isFresh = (h: HostLoad | null, now = Date.now()): h is HostLoad => !!h && Math.abs(now - Date.parse(h.vu)) < FRESH;
