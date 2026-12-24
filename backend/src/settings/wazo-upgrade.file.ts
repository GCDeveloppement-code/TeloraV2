// Échange avec l'hôte pour mettre Wazo à jour (deploy/telora-maj-wazo.py). Telora dépose une
// demande (date et version) et lit l'état : il ne lance rien et n'a aucun droit sur le serveur.
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type Request = { id: string; vers: string; quand: string };
export type Outcome = 'ok' | 'avertissement' | 'refus' | 'restaure' | 'grave';
export type HostState = {
  vu?: string; id?: string; de?: string | null; vers?: string; debut?: string; fin?: string; phase?: 'encours' | 'fini';
  etape?: 'telechargement' | 'sauvegarde' | 'installation' | 'controle' | 'retour'; resultat?: Outcome; message?: string;
};
const dir = () => process.env.TELORA_MAJ_DIR ?? '/run/maj';
const reqFile = () => join(dir(), 'demande', 'demande.json');
const json = async <T>(f: string) => { try { return JSON.parse(await readFile(f, 'utf8')) as T; } catch { return null; } };

export const hostState = () => json<HostState>(join(dir(), 'etat', 'etat.json'));
export const pending = () => json<Request>(reqFile());
export async function ask(r: Request) { await writeFile(`${reqFile()}.tmp`, JSON.stringify(r)); await rename(`${reqFile()}.tmp`, reqFile()); }
export const unask = () => rm(reqFile(), { force: true });

const LIMIT = 4 * 3600_000; // au-delà, une mise à jour « en cours » est considérée comme perdue
export const isRunning = (s: HostState | null, now = Date.now()) => s?.phase === 'encours' && now - Date.parse(s.debut ?? '') < LIMIT;
// Le service de l'hôte passe chaque minute.
export const isReady = (s: HostState | null, now = Date.now()) => !!s && (isRunning(s, now) || now - Date.parse(s.vu ?? '') < 5 * 60_000);
