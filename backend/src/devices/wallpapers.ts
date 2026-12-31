// Fonds d'écran des téléphones fixes Yealink : ceux de frontend/public/fonds (un fichier par
// taille d'écran) et les images envoyées par un client, gardées en base (PhoneWallpaper).
// Servis aux postes par l'adresse de provisioning (deploy/apache-prov.conf), comme les sonneries.
//
// Doc Yealink : wallpaper_upload.url (511 caractères) puis phone_setting.backgrounds = nom du
// fichier ; JPG, PNG ou BMP, 5 Mo et 1,8 Mpx au plus. Écrans couleur seulement : les T30P, T31,
// T41, T42, T43U, T53 et T53W ont un écran en niveaux de gris, sans fond d'écran.
import { spawn } from 'node:child_process';
import { deviceInfo } from './models.catalog';

export const WALLS: [string, string][] = [['fond-nuit', 'Nuit'], ['fond-ocean', 'Océan'], ['fond-foret', 'Forêt'], ['fond-aurore', 'Aurore'], ['fond-braise', 'Braise'], ['fond-ardoise', 'Ardoise']];
// Écran par modèle, d'après les fiches Yealink (T88V : celle du T88W).
const SCREENS: [string, RegExp][] = [
  ['320x240', /^T(33[PG]|34W|44[UW]|52S|73[UW])$/], ['480x272', /^T(29G|46[GSU]|54[SW]|74[UW])$/], ['800x480', /^T(48[GSU]|57W|77U|87W)$/],
  ['960x480', /^T85W$/], ['1024x600', /^T(56A|58[AVW]?|88[VW])$/],
];
export const WALL_SIZES = SCREENS.map(([s]) => s);
// Le fond d'origine est nommé : retirer la ligne laisserait au poste l'image d'avant.
export const WALL_NONE = 'Default.jpg';
const FILE_RE = new RegExp(`^(${WALLS.map(([k]) => k).join('|')}|perso-[0-9a-f]{32})-(${WALL_SIZES.join('|')})\\.jpg$`);

export const wallFile = (id: string, size: string) => (id === WALL_NONE ? WALL_NONE : `${id}-${size}.jpg`);
// Choix (sans la taille) d'après le fichier rangé dans la configuration du poste.
export const wallId = (file: string) => FILE_RE.exec(file)?.[1] ?? WALL_NONE;
export const isWall = (file: string) => file === WALL_NONE || FILE_RE.test(file);

// null : ce modèle n'affiche pas de fond d'écran, ou Telora ne le connaît pas.
export function wallSize(d: { vendor?: string | null; model?: string | null; description?: string | null }): string | null {
  if (deviceInfo(d).vendor !== 'yealink') return null;
  const m = /T\d{2}[A-Z]?(?![A-Z0-9])/.exec(`${d.model || d.description || ''}`.toUpperCase())?.[0];
  return (m && SCREENS.find(([, re]) => re.test(m))?.[0]) || null;
}

const base = () => (process.env.TELORA_WALLS_URL || 'https://prov.appgcd.fr/fonds').replace(/\/+$/, '');
export const wallLines = (file: string): string[] => (file === WALL_NONE ? [] : [`wallpaper_upload.url = ${base()}/${file.startsWith('perso-') ? 'perso/' : ''}${file}`]);

// Image d'un client : le navigateur l'envoie en JPEG de 1024 x 600 au plus. Elle est décodée puis
// réécrite ici à chaque taille d'écran : rien du fichier reçu n'arrive tel quel à un poste.
export const WALL_MAX = 360 * 1024;
const resize = (jpg: Buffer, size: string) => new Promise<Buffer>((ok, ko) => {
  const s = size.replace('x', ':');
  const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'pipe', '-max_pixels', String(1024 * 600), '-f', 'mjpeg', '-i', 'pipe:0',
    '-vf', `scale=${s}:force_original_aspect_ratio=increase,crop=${s}`, '-frames:v', '1', '-map_metadata', '-1', '-q:v', '4', '-f', 'mjpeg', 'pipe:1'], { timeout: 15_000, stdio: ['pipe', 'pipe', 'ignore'] });
  const out: Buffer[] = [];
  p.stdout.on('data', (b) => out.push(b)); p.stdin.on('error', () => undefined); p.on('error', ko);
  p.on('close', (c) => (c === 0 && out.length ? ok(Buffer.concat(out)) : ko(new Error('Image illisible'))));
  p.stdin.end(jpg);
});
// null : ce n'est pas une image que le serveur sait lire.
export async function readWall(b64: string): Promise<[size: string, data: Buffer][] | null> {
  const jpg = Buffer.from(b64, 'base64');
  if (jpg.length < 100 || jpg.length > WALL_MAX || jpg.readUInt16BE(0) !== 0xffd8) return null;
  const out: [string, Buffer][] = [];
  try { for (const s of WALL_SIZES) out.push([s, await resize(jpg, s)]); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw e; return null; }
  return out;
}
