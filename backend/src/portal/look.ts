import { createHash } from 'node:crypto';
import { ICOS, SKINS } from '../auth/dto';

// Ce que le client choisit pour son espace : design, icônes, nom affiché, logo, et les blocs de
// sa vue d'ensemble, dans l'ordre. Un bloc absent est masqué.
export const BLOCKS = ['tiles', 'more', 'chart', 'heat', 'back', 'numbers', 'queues', 'team'] as const;
export type Block = (typeof BLOCKS)[number];
export interface Look { skin: string; ico: string; name: string; home: Block[]; logo: string | null }
export const LOOK0: Look = { skin: 'braise', ico: 'pastilles', name: '', home: ['tiles', 'more', 'chart', 'heat', 'back'], logo: null };

// Une valeur absente ou inconnue (design retiré depuis) revient à celle d'origine.
export function readLook(v: unknown): Look {
  const x = (v && typeof v === 'object' ? v : {}) as Partial<Look>;
  return {
    skin: SKINS.includes(x.skin!) ? x.skin! : LOOK0.skin, ico: ICOS.includes(x.ico!) ? x.ico! : LOOK0.ico,
    name: typeof x.name === 'string' ? x.name : '', logo: typeof x.logo === 'string' ? x.logo : null,
    home: Array.isArray(x.home) ? [...new Set(x.home)].filter((b) => BLOCKS.includes(b)) : LOOK0.home,
  };
}
export const cleanName = (s: string) => s.replace(/[\p{C}\s]+/gu, ' ').trim();

export const LOGO_MAX = 200 * 1024, LOGO_SIDE = 600;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Le navigateur redimensionne et convertit toujours en PNG : rien d'autre n'est accepté.
export function readLogo(b64: string): { data: Buffer; key: string } | null {
  const data = Buffer.from(b64, 'base64');
  if (data.length < 45 || data.length > LOGO_MAX || !data.subarray(0, 8).equals(PNG) || data.toString('latin1', 12, 16) !== 'IHDR') return null;
  const w = data.readUInt32BE(16), h = data.readUInt32BE(20);
  return w && h && w <= LOGO_SIDE && h <= LOGO_SIDE ? { data, key: createHash('sha256').update(data).digest('hex').slice(0, 16) } : null;
}
