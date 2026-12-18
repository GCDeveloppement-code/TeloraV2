// Calculs de la carte des locaux (BETA) : rien ici ne touche au DOM ni à MapLibre.

export type LngLat = [number, number];
export type Ring = LngLat[];
export interface Footprint { type: 'MultiPolygon'; coordinates: Ring[][] }
export interface Room { id: string; level: number; name: string; ring: Ring }
export interface Spot { lineId: number; level: number; lng: number; lat: number }
export interface Fit { lng: number; lat: number; rot: number; w: number; ratio: number; opacity: number }
export interface PlanData { occupied: number[]; rooms: Room[]; spots: Spot[]; fits: Record<string, Fit> }
export interface SitePlan {
  siteKey: string; address: string | null; banKey: string | null; lng: number | null; lat: number | null;
  rnbId: string | null; bdtopoId: string | null; footprint: Footprint | null; heightM: number | null; levels: number;
  data: PlanData; updatedAt?: string; updatedBy?: string; images: { level: number; v: number }[];
}
export interface Batiment {
  rnbId: string; bdtopoId: string | null; footprint: Footprint; adresses: string[];
  heightM: number | null; levelsGuess: number; levelsSource: 'bdtopo' | 'hauteur' | 'defaut'; usage: string | null;
}

export const EMPTY_DATA: PlanData = { occupied: [0], rooms: [], spots: [], fits: {} };
export const levelShort = (l: number) => (l === 0 ? 'RDC' : `${l}`);
export const levelLong = (l: number) => (l === 0 ? 'Rez-de-chaussée' : l === 1 ? '1er étage' : `${l}e étage`);

// Mètres <-> degrés autour d'une latitude (assez précis à l'échelle d'un bâtiment).
const M_LAT = 110_540;
const mLng = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180);
export function offset(o: { lng: number; lat: number }, dx: number, dy: number): LngLat {
  return [o.lng + dx / mLng(o.lat), o.lat + dy / M_LAT];
}
export function metersBetween(a: LngLat, b: LngLat) {
  const dx = (b[0] - a[0]) * mLng((a[1] + b[1]) / 2); const dy = (b[1] - a[1]) * M_LAT;
  return Math.hypot(dx, dy);
}

// Coins du plan d'évacuation calé : haut-gauche, haut-droit, bas-droit, bas-gauche
// (l'ordre attendu par une source « image » de MapLibre). Rotation dans le sens horaire.
export function fitCorners(f: Fit): [LngLat, LngLat, LngLat, LngLat] {
  const w = f.w / 2; const h = (f.w * f.ratio) / 2; const r = (f.rot * Math.PI) / 180;
  const p = (x: number, y: number) => offset(f, x * Math.cos(r) + y * Math.sin(r), -x * Math.sin(r) + y * Math.cos(r));
  return [p(-w, h), p(w, h), p(w, -h), p(-w, -h)];
}

export function bbox(rings: Ring[]): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const r of rings) for (const [x, y] of r) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  return [a, b, c, d];
}
export const outerRings = (f: Footprint) => f.coordinates.map((p) => p[0]);
// Rectangle autour du bâtiment, avec une marge en mètres (sud-ouest, nord-est).
export function paddedBounds(f: Footprint, m: number): [LngLat, LngLat] {
  const [a, b, c, d] = bbox(outerRings(f));
  return [offset({ lng: a, lat: b }, -m, -m), offset({ lng: c, lat: d }, m, m)];
}
export function center(f: Footprint) {
  const [a, b, c, d] = bbox(outerRings(f));
  return { lng: (a + c) / 2, lat: (b + d) / 2 };
}
// Calage de départ d'un plan : centré sur le bâtiment, un peu plus large que lui.
export function initialFit(f: Footprint | null, at: { lng: number; lat: number }, ratio: number): Fit {
  if (!f) return { lng: at.lng, lat: at.lat, rot: 0, w: 40, ratio, opacity: 0.75 };
  const [a, b, c, d] = bbox(outerRings(f)); const m = center(f);
  const w = metersBetween([a, m.lat], [c, m.lat]); const h = metersBetween([m.lng, b], [m.lng, d]);
  return { lng: m.lng, lat: m.lat, rot: 0, w: Math.max(8, Math.max(w, h / ratio) * 1.08), ratio, opacity: 0.75 };
}

// Hauteur d'un niveau : la hauteur du bâtiment divisée en niveaux, 3 m sinon.
export const levelHeight = (heightM: number | null, levels: number) => (heightM && heightM > 0 ? Math.max(2.4, Math.min(6, heightM / levels)) : 3);

// Petit carré autour d'un point (colonne d'un poste en 3D).
export function square(p: { lng: number; lat: number }, side: number): Ring {
  const s = side / 2;
  return [offset(p, -s, -s), offset(p, s, -s), offset(p, s, s), offset(p, -s, s), offset(p, -s, -s)];
}

// Couleur stable d'une pièce d'après son nom (teintes douces, lisibles jour et nuit).
const HUES = [352, 18, 268, 200, 160, 38, 320, 230];
export function roomColor(name: string) {
  let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return `hsl(${HUES[h % HUES.length]} 62% 58%)`;
}

export function ringCentroid(r: Ring): LngLat {
  const pts = r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r;
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}
