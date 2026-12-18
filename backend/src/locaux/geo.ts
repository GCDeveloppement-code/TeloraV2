import { BadGatewayException } from '@nestjs/common';

// Données publiques sur les bâtiments (BETA « Locaux »), toutes gratuites et sans clé :
//  - géocodage de la Base Adresse Nationale (Géoplateforme IGN) : adresse -> clé BAN + point ;
//  - Référentiel National des Bâtiments (RNB) : clé BAN ou point -> bâtiment + contour ;
//  - BD TOPO de l'IGN (WFS) : hauteur du bâtiment et, parfois, nombre d'étages.
// Testé sur des immeubles de bureaux : contour et hauteur fiables, nombre d'étages
// souvent absent ou faux. On ne le donne donc que comme suggestion, à confirmer.
// Ces services ne sont appelés qu'au moment où l'on choisit le bâtiment : le résultat
// est enregistré dans la base de Telora, rien n'en dépend ensuite.

export interface GeoPoint { lng: number; lat: number }
export interface Adresse { label: string; banKey: string; type: string; score: number; lng: number; lat: number }
export interface Batiment {
  rnbId: string; bdtopoId: string | null; footprint: Footprint; adresses: string[];
  heightM: number | null; levelsGuess: number; levelsSource: 'bdtopo' | 'hauteur' | 'defaut'; usage: string | null;
}
export type Ring = [number, number][];
export interface Footprint { type: 'MultiPolygon'; coordinates: Ring[][] }

const UA = 'Telora (GC Developpement)';
const GEOCODE = 'https://data.geopf.fr/geocodage/search';
const RNB = 'https://rnb-api.beta.gouv.fr/api/alpha/buildings/';
const WFS = 'https://data.geopf.fr/wfs/ows';

async function getJson(url: string, what: string): Promise<any> {
  let r: Response;
  try { r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(9000) }); }
  catch { throw new BadGatewayException(`${what} ne répond pas, réessaie dans un instant`); }
  if (r.status === 429) throw new BadGatewayException(`${what} : trop de demandes, réessaie dans une minute`);
  if (!r.ok) throw new BadGatewayException(`${what} indisponible (code ${r.status})`);
  try { return await r.json(); } catch { throw new BadGatewayException(`${what} : réponse illisible`); }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(+v) ? +v : null);
const okLngLat = (lng: number, lat: number) => Math.abs(lng) <= 180 && Math.abs(lat) <= 90;

export async function geocode(q: string): Promise<Adresse[]> {
  const u = `${GEOCODE}?index=address&limit=6&q=${encodeURIComponent(q.slice(0, 200))}`;
  return parseGeocode(await getJson(u, 'Le service d’adresses'));
}

export function parseGeocode(j: any): Adresse[] {
  return (Array.isArray(j?.features) ? j.features : []).flatMap((f: any) => {
    const p = f?.properties ?? {}; const c = f?.geometry?.coordinates;
    const lng = num(c?.[0]); const lat = num(c?.[1]);
    if (lng === null || lat === null || !p.id) return [];
    return [{ label: String(p.label ?? ''), banKey: String(p.id), type: String(p.type ?? ''), score: num(p.score) ?? 0, lng, lat }];
  });
}

// Contour RNB vers un MultiPolygon propre (anneaux fermés, coordonnées valides).
export function toFootprint(shape: any): Footprint | null {
  if (!shape || typeof shape !== 'object') return null;
  const polys: any[] = shape.type === 'Polygon' ? [shape.coordinates] : shape.type === 'MultiPolygon' ? shape.coordinates : [];
  const out: Ring[][] = [];
  for (const poly of Array.isArray(polys) ? polys : []) {
    const rings: Ring[] = [];
    for (const ring of Array.isArray(poly) ? poly : []) {
      const pts = (Array.isArray(ring) ? ring : []).map((p: any) => [num(p?.[0]), num(p?.[1])])
        .filter((p: any[]): p is [number, number] => p[0] !== null && p[1] !== null && okLngLat(p[0], p[1]));
      if (pts.length < 3) continue;
      const a = pts[0]; const b = pts[pts.length - 1];
      if (a[0] !== b[0] || a[1] !== b[1]) pts.push([a[0], a[1]]);
      if (pts.length >= 4 && pts.length <= 2000) rings.push(pts);
    }
    if (rings.length) out.push(rings);
  }
  return out.length ? { type: 'MultiPolygon', coordinates: out } : null;
}

function adresseLabel(a: any): string {
  const n = [a?.street_number, a?.street_rep].filter(Boolean).join(' ');
  return [[n, a?.street].filter(Boolean).join(' '), [a?.city_zipcode, a?.city_name].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

export interface RnbRow { rnbId: string; bdtopoId: string | null; footprint: Footprint; adresses: string[] }
export function parseRnb(j: any): RnbRow[] {
  const rows: any[] = Array.isArray(j) ? j : Array.isArray(j?.results) ? j.results : [];
  return rows.flatMap((b) => {
    if (!b?.rnb_id || b.is_active === false || b.status === 'demolished') return [];
    const footprint = toFootprint(b.shape);
    if (!footprint) return [];
    const ext = (Array.isArray(b.ext_ids) ? b.ext_ids : []).find((e: any) => e?.source === 'bdtopo');
    return [{
      rnbId: String(b.rnb_id), bdtopoId: ext?.id ? String(ext.id) : null, footprint,
      adresses: (Array.isArray(b.addresses) ? b.addresses : []).map(adresseLabel).filter(Boolean).slice(0, 8),
    }];
  });
}

// Point dans un polygone (anneau extérieur moins les trous), lancer de rayon classique.
function inRing(p: GeoPoint, ring: Ring) {
  let ins = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
    if ((yi > p.lat) !== (yj > p.lat) && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
export function contains(f: Footprint, p: GeoPoint) {
  return f.coordinates.some(([outer, ...holes]) => inRing(p, outer) && !holes.some((h) => inRing(p, h)));
}
export function centroid(f: Footprint): GeoPoint {
  const pts = f.coordinates.flatMap((poly) => poly[0].slice(0, -1));
  return { lng: pts.reduce((s, p) => s + p[0], 0) / pts.length, lat: pts.reduce((s, p) => s + p[1], 0) / pts.length };
}
const dist2 = (a: GeoPoint, b: GeoPoint) => ((a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) ** 2 + (a.lat - b.lat) ** 2;

// Bâtiment sous un clic : celui qui contient le point, sinon le plus proche.
export function pickAt(rows: RnbRow[], p: GeoPoint): RnbRow[] {
  const inside = rows.filter((r) => contains(r.footprint, p));
  if (inside.length) return inside;
  return [...rows].sort((a, b) => dist2(centroid(a.footprint), p) - dist2(centroid(b.footprint), p)).slice(0, 1);
}

// Niveaux : le nombre d'étages de la BD TOPO n'est gardé que s'il colle à la hauteur
// (entre 2,4 m et 4,6 m par niveau). Sinon on part de la hauteur (environ 3 m par niveau).
// Un bâtiment industriel ou commercial (atelier, entrepôt) est haut sans avoir d'étages :
// on garde alors son nombre d'étages, 1 par défaut.
export function guessLevels(heightM: number | null, etages: number | null, hall = false): { levels: number; source: Batiment['levelsSource'] } {
  if (hall) return etages !== null && etages >= 1 && etages <= 80 ? { levels: Math.round(etages), source: 'bdtopo' } : { levels: 1, source: 'defaut' };
  if (heightM !== null && heightM > 0) {
    if (etages !== null && etages >= 1) {
      const per = heightM / etages;
      if (per >= 2.4 && per <= 4.6) return { levels: Math.min(80, Math.round(etages)), source: 'bdtopo' };
    }
    return { levels: Math.max(1, Math.min(80, Math.round(heightM / 3))), source: 'hauteur' };
  }
  if (etages !== null && etages >= 1 && etages <= 80) return { levels: Math.round(etages), source: 'bdtopo' };
  return { levels: 1, source: 'defaut' };
}

export async function rnbByBan(banKey: string): Promise<RnbRow[]> {
  if (!/^[\w-]{3,60}$/.test(banKey)) return [];
  return parseRnb(await getJson(`${RNB}?cle_interop_ban=${encodeURIComponent(banKey)}`, 'Le référentiel des bâtiments'));
}

export async function rnbAround(p: GeoPoint, r = 0.0006): Promise<RnbRow[]> {
  const bb = [p.lng - r, p.lat - r * 0.7, p.lng + r, p.lat + r * 0.7].map((x) => x.toFixed(6)).join(',');
  return parseRnb(await getJson(`${RNB}?bbox=${bb}`, 'Le référentiel des bâtiments'));
}

// Hauteur et étages BD TOPO : recherche autour du centre du bâtiment, puis sur l'identifiant.
export async function bdtopo(id: string | null, at: GeoPoint): Promise<{ heightM: number | null; etages: number | null; usage: string | null; hall: boolean }> {
  const none = { heightM: null, etages: null, usage: null, hall: false };
  if (!id) return none;
  const r = 0.0009;
  const bb = `${(at.lat - r).toFixed(6)},${(at.lng - r).toFixed(6)},${(at.lat + r).toFixed(6)},${(at.lng + r).toFixed(6)},urn:ogc:def:crs:EPSG::4326`;
  const u = `${WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:batiment&OUTPUTFORMAT=application/json&COUNT=200&BBOX=${bb}`;
  const j = await getJson(u, 'La BD TOPO').catch(() => null);
  return parseBdtopo(j, id) ?? none;
}
export function parseBdtopo(j: any, id: string) {
  const f = (Array.isArray(j?.features) ? j.features : []).find((x: any) => x?.properties?.cleabs === id);
  if (!f) return null;
  const p = f.properties;
  const h = num(p.hauteur);
  return { heightM: h !== null && h > 0 && h < 400 ? Math.round(h * 10) / 10 : null, etages: num(p.nombre_d_etages), usage: p.usage_1 ? String(p.usage_1) : null, hall: /industriel/i.test(String(p.nature ?? '')) };
}

export async function enrich(rows: RnbRow[]): Promise<Batiment[]> {
  return Promise.all(rows.slice(0, 6).map(async (b) => {
    const t = await bdtopo(b.bdtopoId, centroid(b.footprint));
    const g = guessLevels(t.heightM, t.etages, t.hall);
    return { rnbId: b.rnbId, bdtopoId: b.bdtopoId, footprint: b.footprint, adresses: b.adresses, heightM: t.heightM, levelsGuess: g.levels, levelsSource: g.source, usage: t.usage };
  }));
}
