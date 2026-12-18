import { BadRequestException } from '@nestjs/common';
import { toFootprint, type Footprint, type Ring } from './geo';

// Ce que le chef de projet dessine sur le bâtiment. Niveau 0 = rez-de-chaussée.
//  - occupied : niveaux occupés par le client (un immeuble est souvent partagé) ;
//  - rooms    : pièces tracées sur un niveau (anneau fermé en longitude, latitude) ;
//  - spots    : emplacement d'une ligne (poste) sur un niveau ;
//  - fits     : calage du plan d'évacuation de chaque niveau (centre, rotation en degrés,
//               largeur en mètres, rapport hauteur/largeur de l'image, opacité).
export interface Room { id: string; level: number; name: string; ring: Ring }
export interface Spot { lineId: number; level: number; lng: number; lat: number }
export interface Fit { lng: number; lat: number; rot: number; w: number; ratio: number; opacity: number }
export interface PlanData { occupied: number[]; rooms: Room[]; spots: Spot[]; fits: Record<string, Fit> }

export const MAX_LEVELS = 80;
export const EMPTY: PlanData = { occupied: [0], rooms: [], spots: [], fits: {} };

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const lvl = (v: unknown, levels: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < levels ? (v as number) : null);
const lngLat = (lng: unknown, lat: unknown) => fin(lng) && fin(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90;
const txt = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

// Nettoyage de ce qui arrive du navigateur : rien d'inattendu n'est gardé.
export function sanitize(raw: any, levels: number): PlanData {
  if (!raw || typeof raw !== 'object') throw new BadRequestException('Plan illisible');
  const occupied: number[] = [];
  for (const x of Array.isArray(raw.occupied) ? raw.occupied : []) { const l = lvl(x, levels); if (l !== null && !occupied.includes(l)) occupied.push(l); }
  occupied.sort((a, b) => a - b);
  const rooms: Room[] = [];
  for (const r of (Array.isArray(raw.rooms) ? raw.rooms : []).slice(0, 400)) {
    const level = lvl(r?.level, levels);
    const ring = (Array.isArray(r?.ring) ? r.ring : []).slice(0, 80).filter((p: any) => lngLat(p?.[0], p?.[1])).map((p: any) => [p[0], p[1]] as [number, number]);
    if (level === null || ring.length < 4 || !/^[\w-]{1,40}$/.test(String(r?.id ?? ''))) continue;
    rooms.push({ id: String(r.id), level, name: txt(r.name, 60) || 'Pièce', ring });
  }
  const seen = new Set<number>();
  const spots: Spot[] = [];
  for (const s of (Array.isArray(raw.spots) ? raw.spots : []).slice(0, 1000)) {
    const level = lvl(s?.level, levels);
    if (level === null || !Number.isInteger(s?.lineId) || s.lineId <= 0 || seen.has(s.lineId) || !lngLat(s?.lng, s?.lat)) continue;
    seen.add(s.lineId);
    spots.push({ lineId: s.lineId, level, lng: s.lng, lat: s.lat });
  }
  const fits: Record<string, Fit> = {};
  for (const [k, f] of Object.entries(raw.fits && typeof raw.fits === 'object' ? raw.fits : {})) {
    const level = lvl(Number(k), levels); const x: any = f;
    if (level === null || !lngLat(x?.lng, x?.lat) || !fin(x?.rot) || !fin(x?.w) || !fin(x?.ratio) || !fin(x?.opacity)) continue;
    fits[String(level)] = {
      lng: x.lng, lat: x.lat, rot: ((x.rot % 360) + 360) % 360, w: Math.min(2000, Math.max(2, x.w)),
      ratio: Math.min(20, Math.max(0.05, x.ratio)), opacity: Math.min(1, Math.max(0.05, x.opacity)),
    };
  }
  return { occupied: occupied.length ? occupied : [0], rooms, spots, fits };
}

// Bâtiment envoyé par le navigateur (choisi parmi ceux que Telora a trouvés).
export function cleanFootprint(raw: unknown): Footprint | null {
  if (raw === null || raw === undefined) return null;
  const f = toFootprint(raw);
  if (!f) throw new BadRequestException('Contour du bâtiment illisible');
  if (f.coordinates.reduce((s, p) => s + p.reduce((t, r) => t + r.length, 0), 0) > 4000) throw new BadRequestException('Contour du bâtiment trop détaillé');
  return f;
}

// Plan d'évacuation : photo JPEG, PNG ou WebP, reconnue à ses premiers octets.
export function sniffImage(b: Buffer): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}
