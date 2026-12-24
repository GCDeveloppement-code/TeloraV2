'use client';
// BETA « Locaux » : le plan des bureaux d'un site, pour retrouver un poste pendant un support.
// Le bâtiment vient des données publiques (RNB, BD TOPO), le chef de projet y pose les niveaux,
// cale la photo du plan d'évacuation, trace les pièces et place les postes. L'état des postes
// (enregistré, hors ligne, à provisionner) se lit directement sur le plan, en 3D ou à plat.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource, type ImageSource, type Map as MlMap, type MapMouseEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { TerraDraw, TerraDrawPolygonMode, TerraDrawRectangleMode, TerraDrawSelectMode } from 'terra-draw';
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter';
import {
  Box, Building2, Check, Crosshair, Eye, Hand, ImagePlus, Layers, Loader2, LocateFixed, Map as MapIcon, Minus, MousePointer2, Move,
  Pentagon, Phone, Plus, RotateCcw, RotateCw, Search, Square, Trash2, TriangleAlert, X,
} from '@/components/icons';
import { api } from '@/lib/api';
import { Help } from '@/components/Help';
import {
  EMPTY_DATA, bbox, center, paddedBounds, fitCorners, initialFit, levelHeight, levelLong, levelShort, outerRings, ringCentroid, roomColor, square,
  type Batiment, type Fit, type PlanData, type Room, type SitePlan,
} from './geo';
import './locaux.css';

export interface Poste { lineId: number; deviceId: string | null; ext: string; who: string; model: string; mac: string; st: 'ok' | 'off' | 'fail' | 'none'; detail: string }
interface Site { key: string; name: string }
interface Adresse { label: string; banKey: string; type: string; score: number; lng: number; lat: number }
type View = '3d' | '2d';
type Tool = 'nav' | 'rect' | 'poly' | 'edit' | 'fit' | 'pick' | 'place';

const STYLE = (night: boolean) => `https://tiles.openfreemap.org/styles/${night ? 'dark' : 'positron'}`;
const blank = (siteKey: string): SitePlan => ({ siteKey, address: null, banKey: null, lng: null, lat: null, rnbId: null, bdtopoId: null, footprint: null, heightM: null, levels: 1, data: EMPTY_DATA, images: [] });
const PAL = (night: boolean) => night
  ? { acc: '#ff6b5e', soft: '#7a2f3c', slab: '#3a2f3f', ok: '#2fd193', off: '#ff6b6b', fail: '#f0a35a', none: '#8d8496', ink: '#f3eef1', halo: '#0c090d' }
  : { acc: '#c8323d', soft: '#e7a3a8', slab: '#d9d3dc', ok: '#0f8a5f', off: '#c8191f', fail: '#a15c07', none: '#8a8494', ink: '#150e13', halo: '#ffffff' };
const fc = (features: unknown[]) => ({ type: 'FeatureCollection', features }) as any;
const still = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const STATE: Record<Poste['st'], string> = { ok: 'Enregistré', off: 'Hors ligne', fail: 'À provisionner', none: 'Sans poste' };
const LINE_MIME = 'text/x-telora-line';
const hm = (n: number | null) => (n === null ? '' : `${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} m`);

function vis(map: MlMap, ids: string[], on: boolean) {
  for (const i of ids) if (map.getLayer(i)) map.setLayoutProperty(i, 'visibility', on ? 'visible' : 'none');
}

function addLayers(map: MlMap, night: boolean) {
  const C = PAL(night);
  // Voile autour du site : seul le bâtiment et ses abords restent nets.
  map.addSource('lx-mask', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'lx-mask', type: 'fill', source: 'lx-mask', paint: { 'fill-color': C.halo, 'fill-opacity': night ? 0.62 : 0.7 } });
  for (const s of ['lx-bat', 'lx-slabs', 'lx-rooms', 'lx-roomlabels', 'lx-rooms3d', 'lx-spots', 'lx-spots3d', 'lx-cand']) map.addSource(s, { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'lx-bat-fill', type: 'fill', source: 'lx-bat', paint: { 'fill-color': C.acc, 'fill-opacity': 0.07 } });
  map.addLayer({ id: 'lx-rooms-fill', type: 'fill', source: 'lx-rooms', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.3 } });
  map.addLayer({ id: 'lx-rooms-line', type: 'line', source: 'lx-rooms', paint: { 'line-color': ['get', 'color'], 'line-width': 1.6 } });
  map.addLayer({ id: 'lx-bat-line', type: 'line', source: 'lx-bat', paint: { 'line-color': C.acc, 'line-width': 2.6 } });
  map.addLayer({ id: 'lx-cand-fill', type: 'fill', source: 'lx-cand', paint: { 'fill-color': C.acc, 'fill-opacity': 0.22 } });
  map.addLayer({ id: 'lx-cand-line', type: 'line', source: 'lx-cand', paint: { 'line-color': C.acc, 'line-width': 2.2, 'line-dasharray': [2, 1.4] } });
  map.addLayer({ id: 'lx-slabs', type: 'fill-extrusion', source: 'lx-slabs', paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-opacity': 0.82 } });
  map.addLayer({ id: 'lx-rooms3d', type: 'fill-extrusion', source: 'lx-rooms3d', paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-opacity': 0.6 } });
  map.addLayer({ id: 'lx-spots3d', type: 'fill-extrusion', source: 'lx-spots3d', paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-opacity': 0.95 } });
  map.addLayer({ id: 'lx-roomlabels', type: 'symbol', source: 'lx-roomlabels', layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 12.5, 'text-allow-overlap': false }, paint: { 'text-color': C.ink, 'text-halo-color': C.halo, 'text-halo-width': 1.6 } });
  map.addLayer({ id: 'lx-spots-halo', type: 'circle', source: 'lx-spots', paint: { 'circle-radius': 15, 'circle-color': ['get', 'color'], 'circle-opacity': 0.22, 'circle-pitch-alignment': 'map' } });
  map.addLayer({ id: 'lx-spots', type: 'circle', source: 'lx-spots', paint: { 'circle-radius': ['case', ['boolean', ['get', 'sel'], false], 9.5, 7], 'circle-color': ['get', 'color'], 'circle-stroke-color': C.halo, 'circle-stroke-width': 2.5 } });
  map.addLayer({ id: 'lx-spots-label', type: 'symbol', source: 'lx-spots', layout: { 'text-field': ['get', 'ext'], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-offset': [0, 1.35], 'text-anchor': 'top', 'text-allow-overlap': true }, paint: { 'text-color': C.ink, 'text-halo-color': C.halo, 'text-halo-width': 1.6 } });
}

function makeDraw(map: MlMap, night: boolean) {
  const C = PAL(night);
  const line = { fillColor: C.acc as `#${string}`, fillOpacity: 0, outlineColor: C.acc as `#${string}`, outlineWidth: 1.5 };
  const draw = new TerraDraw({
    adapter: new TerraDrawMapLibreGLAdapter({ map }),
    modes: [
      new TerraDrawRectangleMode({ styles: { ...line, fillOpacity: 0.12 } }),
      new TerraDrawPolygonMode({ styles: { ...line, closingPointColor: C.acc as `#${string}`, closingPointOutlineColor: C.halo as `#${string}` } }),
      new TerraDrawSelectMode({
        flags: {
          polygon: { feature: { draggable: true, coordinates: { midpoints: true, draggable: true, deletable: true } } },
          rectangle: { feature: { draggable: true, coordinates: { draggable: true } } },
        },
        styles: { selectedPolygonColor: C.acc as `#${string}`, selectedPolygonFillOpacity: 0.12, selectedPolygonOutlineColor: C.acc as `#${string}`, selectionPointColor: C.acc as `#${string}`, midPointColor: C.acc as `#${string}` },
      }),
    ],
  });
  draw.start();
  return draw;
}

export default function Locaux({ id, postes, night, say, onPoste }: { id: string; postes: Poste[]; night: boolean; say: (t: string) => void; onPoste: (ext: string) => void }) {
  const [sites, setSites] = useState<Site[] | null>(null);
  const [all, setAll] = useState<Record<string, SitePlan>>({});
  const [city, setCity] = useState('');
  const [siteKey, setSiteKey] = useState('main');
  const [loadErr, setLoadErr] = useState('');
  const [level, setLevel] = useState(0);
  const [view, setView] = useState<View>('3d');
  const [tool, setTool] = useState<Tool>('nav');
  const [armed, setArmed] = useState<number | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [selPos, setSelPos] = useState<{ x: number; y: number } | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [choose, setChoose] = useState(false);
  const [q, setQ] = useState('');
  const [adresses, setAdresses] = useState<Adresse[] | null>(null);
  const [addr, setAddr] = useState<Adresse | null>(null);
  const [searching, setSearching] = useState(false);
  const [cands, setCands] = useState<Batiment[] | null>(null);
  const [candBusy, setCandBusy] = useState(false);
  const [guess, setGuess] = useState<{ levels: number; source: Batiment['levelsSource']; heightM: number | null } | null>(null);
  const [find, setFind] = useState('');
  const [upBusy, setUpBusy] = useState(false);
  const [erase, setErase] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const [ready, setReady] = useState(0);

  const plan = all[siteKey] ?? blank(siteKey);
  const box = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const drawRef = useRef<TerraDraw | null>(null);
  const allRef = useRef(all);
  const S = useRef({ plan, level, view, tool, armed, postes, siteKey, sel, cands, night });
  S.current = { plan, level, view, tool, armed, postes, siteKey, sel, cands, night };
  const pending = useRef<string[]>([]);
  const saveT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rise = useRef(1);
  const drawKey = useRef('');
  const silent = useRef(false);
  const planUrl = useRef('');

  // Lecture des plans du client.
  useEffect(() => {
    api<{ city: string; sites: Site[]; plans: SitePlan[] }>(`/clients/${id}/locaux`).then((r) => {
      const m: Record<string, SitePlan> = {};
      for (const p of r.plans) m[p.siteKey] = { ...p, data: { ...EMPTY_DATA, ...(p.data ?? {}) } };
      allRef.current = m; setAll(m); setCity(r.city); setQ(r.city);
      const first = r.sites[0]?.key ?? 'main';
      setSiteKey(first); setChoose(!m[first]?.footprint); setLevel(m[first]?.data.occupied[0] ?? 0);
      setView(m[first]?.footprint ? '3d' : '2d');
      setSites(r.sites);
    }).catch((e) => setLoadErr(e.message));
  }, [id]);

  // Enregistrement : regroupé, avec la liste lisible des changements pour l'historique.
  const save = useCallback(async (key: string) => {
    const p = allRef.current[key]; if (!p) return;
    const changes = pending.current.splice(0, 30);
    setStatus('saving');
    try {
      const r = await api<SitePlan>(`/clients/${id}/locaux/${encodeURIComponent(key)}`, { method: 'PUT', body: {
        address: p.address, banKey: p.banKey, lng: p.lng, lat: p.lat, rnbId: p.rnbId, bdtopoId: p.bdtopoId,
        footprint: p.footprint, heightM: p.heightM, levels: p.levels, data: p.data, changes,
      } });
      setAll((a) => { allRef.current = { ...a, [key]: { ...a[key], images: r.images, updatedAt: r.updatedAt, updatedBy: r.updatedBy } }; return allRef.current; });
      setStatus('saved');
    } catch (e: any) { pending.current.unshift(...changes); setStatus('error'); say(`Plan non enregistré : ${e.message}`); }
  }, [id, say]);

  const commit = useCallback((fn: (p: SitePlan) => SitePlan, msg?: string) => {
    const key = S.current.siteKey;
    setAll((a) => { allRef.current = { ...a, [key]: fn(a[key] ?? blank(key)) }; return allRef.current; });
    if (msg && !pending.current.includes(msg)) pending.current.push(msg);
    if (saveT.current) clearTimeout(saveT.current);
    setStatus('saving');
    saveT.current = setTimeout(() => { saveT.current = null; save(key); }, 800);
  }, [save]);
  const upd = useCallback((fn: (d: PlanData) => PlanData, msg?: string) => commit((p) => ({ ...p, data: fn(p.data) }), msg), [commit]);
  const flush = useCallback(async () => { if (saveT.current) { clearTimeout(saveT.current); saveT.current = null; await save(S.current.siteKey); } }, [save]);
  useEffect(() => () => { if (saveT.current) { clearTimeout(saveT.current); save(S.current.siteKey); } }, [save]);

  const posteOf = useCallback((lineId: number) => S.current.postes.find((p) => p.lineId === lineId), []);
  const extOf = (lineId: number) => posteOf(lineId)?.ext ?? String(lineId);

  // Données vers la carte : tout ce qui est dessiné vient de l'état React.
  const push = useCallback(() => {
    const map = mapRef.current; if (!map || !map.getSource('lx-bat')) return;
    const { plan: p, level: lv, view: v, postes: ps, sel: se, cands: cd, night: nt } = S.current;
    const C = PAL(nt); const f = p.footprint; const h = levelHeight(p.heightM, p.levels); const k = rise.current;
    const occ = new Set(p.data.occupied);
    const byLine = new Map(ps.map((x) => [x.lineId, x]));
    const colorOf = (lineId: number) => C[byLine.get(lineId)?.st ?? 'none'];
    const set = (s: string, features: unknown[]) => (map.getSource(s) as GeoJSONSource | undefined)?.setData(fc(features));
    set('lx-bat', f ? [{ type: 'Feature', properties: {}, geometry: f }] : []);
    set('lx-slabs', f && v === '3d' ? Array.from({ length: p.levels }, (_, l) => ({
      type: 'Feature', geometry: f, properties: { base: l * h * k, top: (l * h + (l === lv ? 0.5 : 0.28)) * k, color: l === lv ? C.acc : occ.has(l) ? C.soft : C.slab },
    })) : []);
    const lvRooms = p.data.rooms.filter((r) => r.level === lv);
    set('lx-rooms', v === '2d' ? lvRooms.map((r) => ({ type: 'Feature', properties: { color: roomColor(r.name) }, geometry: { type: 'Polygon', coordinates: [r.ring] } })) : []);
    set('lx-roomlabels', v === '2d' ? lvRooms.map((r) => ({ type: 'Feature', properties: { name: r.name }, geometry: { type: 'Point', coordinates: ringCentroid(r.ring) } })) : []);
    set('lx-rooms3d', v === '3d' ? p.data.rooms.filter((r) => occ.has(r.level)).map((r) => ({
      type: 'Feature', geometry: { type: 'Polygon', coordinates: [r.ring] }, properties: { color: roomColor(r.name), base: (r.level * h + 0.3) * k, top: (r.level * h + h * 0.6) * k },
    })) : []);
    set('lx-spots', v === '2d' ? p.data.spots.filter((s) => s.level === lv).map((s) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [s.lng, s.lat] }, properties: { lineId: s.lineId, ext: byLine.get(s.lineId)?.ext ?? '?', color: colorOf(s.lineId), sel: se === s.lineId },
    })) : []);
    set('lx-spots3d', v === '3d' ? p.data.spots.map((s) => ({
      type: 'Feature', geometry: { type: 'Polygon', coordinates: [square(s, se === s.lineId ? 1.3 : 0.9)] }, properties: { color: colorOf(s.lineId), base: (s.level * h + 0.3) * k, top: (s.level * h + 2) * k },
    })) : []);
    set('lx-cand', (cd ?? []).map((b, i) => ({ type: 'Feature', properties: { i }, geometry: b.footprint })));
    vis(map, ['lx-slabs', 'lx-rooms3d', 'lx-spots3d'], v === '3d');
    vis(map, ['lx-rooms-fill', 'lx-rooms-line', 'lx-roomlabels', 'lx-spots-halo', 'lx-spots', 'lx-spots-label'], v === '2d');
    // Plan d'évacuation du niveau, posé sous les pièces (à plat seulement).
    const img = p.images.find((i) => i.level === lv); const fit = p.data.fits[String(lv)];
    const src = map.getSource('lx-plan') as ImageSource | undefined;
    if (!img || !fit || v !== '2d') {
      if (map.getLayer('lx-plan')) map.removeLayer('lx-plan');
      if (src) map.removeSource('lx-plan');
      planUrl.current = '';
    } else {
      const url = `/api/clients/${id}/locaux/${encodeURIComponent(p.siteKey)}/plans/${lv}?v=${img.v}`;
      const coords = fitCorners(fit);
      if (src && planUrl.current === url) src.setCoordinates(coords);
      else {
        if (map.getLayer('lx-plan')) map.removeLayer('lx-plan');
        if (src) map.removeSource('lx-plan');
        map.addSource('lx-plan', { type: 'image', url, coordinates: coords });
        map.addLayer({ id: 'lx-plan', type: 'raster', source: 'lx-plan', paint: { 'raster-opacity': fit.opacity, 'raster-fade-duration': 0 } }, 'lx-rooms-fill');
        planUrl.current = url;
      }
      map.setPaintProperty('lx-plan', 'raster-opacity', fit.opacity);
    }
  }, [id]);

  // Le bâtiment « monte » quand on vient de le choisir.
  const grow = useCallback(() => {
    if (still()) { rise.current = 1; push(); return; }
    const t0 = performance.now();
    const step = (t: number) => { const x = Math.min(1, (t - t0) / 1100); rise.current = 1 - (1 - x) ** 3; push(); if (x < 1) requestAnimationFrame(step); };
    rise.current = 0; requestAnimationFrame(step);
  }, [push]);

  const frame = useCallback((f: SitePlan['footprint'], dur = 1200) => {
    const map = mapRef.current; if (!map || !f) return;
    const [a, b, c, d] = bbox(outerRings(f));
    map.fitBounds([[a, b], [c, d]], { padding: { top: 90, bottom: 70, left: 60, right: 90 }, maxZoom: 19.5, duration: still() ? 0 : dur, pitch: S.current.view === '3d' ? 58 : 0, bearing: S.current.view === '3d' ? -24 : 0 });
  }, []);

  // Actions appelées depuis la carte (gardées dans une référence : la carte est liée une seule fois).
  const findBuildings = useCallback(async (b: { banKey?: string; lng?: number; lat?: number }) => {
    setCandBusy(true); setCands(null);
    try {
      const r = await api<{ batiments: Batiment[] }>(`/clients/${id}/locaux/batiments`, { method: 'POST', body: b });
      if (!r.batiments.length) { say('Aucun bâtiment trouvé ici, désigne-le sur la carte'); setTool('pick'); }
      else if (r.batiments.length === 1) fns.current.chooseBuilding(r.batiments[0]);
      else setCands(r.batiments);
    } catch (e: any) { say(e.message); }
    setCandBusy(false);
  }, [id, say]);

  const chooseBuilding = useCallback((b: Batiment) => {
    const label = addr?.label ?? b.adresses[0] ?? 'Bâtiment désigné sur la carte';
    const at = addr ?? center(b.footprint);
    const first = !S.current.plan.footprint;
    const n = first ? b.levelsGuess : S.current.plan.levels;
    commit((p) => {
      const keep = (l: number) => l < n;
      return {
        ...p, address: label, banKey: addr?.banKey ?? null, lng: at.lng, lat: at.lat, rnbId: b.rnbId, bdtopoId: b.bdtopoId, footprint: b.footprint, heightM: b.heightM, levels: n,
        images: p.images.filter((i) => keep(i.level)),
        data: { ...p.data, occupied: p.data.occupied.filter(keep).length ? p.data.occupied.filter(keep) : [0], rooms: p.data.rooms.filter((r) => keep(r.level)), spots: p.data.spots.filter((s) => keep(s.level)), fits: Object.fromEntries(Object.entries(p.data.fits).filter(([l]) => keep(+l))) },
      };
    }, `Bâtiment choisi : ${label}`);
    if (first) setGuess({ levels: b.levelsGuess, source: b.levelsSource, heightM: b.heightM });
    setCands(null); setChoose(false); setAdresses(null); setTool('nav');
    if (first) setView('3d');
    setLevel((l) => Math.min(l, n - 1));
    setTimeout(() => { frame(b.footprint, 1400); grow(); }, 30);
  }, [addr, commit, frame, grow]);

  const placeSpot = useCallback((lineId: number, ll: { lng: number; lat: number }) => {
    const lv = S.current.level; const moved = S.current.plan.data.spots.some((s) => s.lineId === lineId);
    upd((d) => ({ ...d, occupied: d.occupied.includes(lv) ? d.occupied : [...d.occupied, lv].sort((a, b) => a - b), spots: [...d.spots.filter((s) => s.lineId !== lineId), { lineId, level: lv, lng: ll.lng, lat: ll.lat }] }),
      `Poste ${extOf(lineId)} ${moved ? 'déplacé' : 'placé'} (${levelLong(lv).toLowerCase()})`);
    setArmed(null); setTool('nav'); setSel(lineId);
  }, [upd]); // eslint-disable-line react-hooks/exhaustive-deps

  const fns = useRef({ chooseBuilding, findBuildings, placeSpot });
  fns.current = { chooseBuilding, findBuildings, placeSpot };

  // Carte : recréée quand on passe du jour à la nuit (le fond change), l'état reste.
  useEffect(() => {
    if (!sites || !box.current) return;
    const p = allRef.current[S.current.siteKey];
    const c = p?.footprint ? center(p.footprint) : p?.lng != null && p?.lat != null ? { lng: p.lng, lat: p.lat } : null;
    const v = S.current.view;
    const map = new maplibregl.Map({
      container: box.current, style: STYLE(night), center: c ? [c.lng, c.lat] : [-0.88, 47.06], zoom: c ? 18.3 : 8,
      pitch: v === '3d' ? 58 : 0, bearing: v === '3d' ? -24 : 0, maxPitch: 75, maxZoom: 22, attributionControl: false, fadeDuration: 0,
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'Bâtiments : RNB, BD TOPO © IGN' }), 'bottom-left');
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    mapRef.current = map;
    let drag: { kind: 'spot'; lineId: number; moved: boolean } | { kind: 'fit'; start: maplibregl.LngLat; base: Fit } | null = null;
    map.on('load', () => {
      addLayers(map, night);
      const draw = makeDraw(map, night);
      drawRef.current = draw; drawKey.current = ''; planUrl.current = '';
      draw.on('finish', (fid, ctx) => {
        const f = draw.getSnapshotFeature(fid) as any;
        if (!f || f.geometry?.type !== 'Polygon') return;
        const ring = f.geometry.coordinates[0] as Room['ring']; const rid = String(fid); const lv = S.current.level;
        if (ctx.action === 'draw') {
          const name = `Pièce ${S.current.plan.data.rooms.filter((r) => r.level === lv).length + 1}`;
          upd((d) => ({ ...d, rooms: [...d.rooms, { id: rid, level: lv, name, ring }] }), `Pièce ajoutée : ${name} (${levelLong(lv).toLowerCase()})`);
          setFresh(rid);
        } else {
          const r = S.current.plan.data.rooms.find((x) => x.id === rid);
          upd((d) => ({ ...d, rooms: d.rooms.map((x) => (x.id === rid ? { ...x, ring } : x)) }), r ? `Pièce modifiée : ${r.name}` : undefined);
        }
      });
      draw.on('change', (ids, type) => {
        if (silent.current || type !== 'delete') return;
        const gone = ids.map(String);
        const names = S.current.plan.data.rooms.filter((r) => gone.includes(r.id)).map((r) => r.name);
        if (names.length) upd((d) => ({ ...d, rooms: d.rooms.filter((r) => !gone.includes(r.id)) }), `Pièce supprimée : ${names.join(', ')}`);
      });
      setReady((n) => n + 1);
      const fp = allRef.current[S.current.siteKey]?.footprint;
      if (fp) frame(fp, 0);
    });
    map.on('click', (e) => {
      const st = S.current;
      if (st.tool === 'pick') { setTool('nav'); fns.current.findBuildings({ lng: e.lngLat.lng, lat: e.lngLat.lat }); return; }
      if (st.tool === 'place' && st.armed) { fns.current.placeSpot(st.armed, e.lngLat); return; }
      if (st.cands?.length) {
        const f = map.queryRenderedFeatures(e.point, { layers: ['lx-cand-fill'] })[0];
        if (f) { fns.current.chooseBuilding(st.cands[Number(f.properties?.i)]); return; }
      }
      if (st.tool !== 'nav' || drag) return;
      const s = map.getLayer('lx-spots') ? map.queryRenderedFeatures(e.point, { layers: ['lx-spots'] })[0] : null;
      setSel(s ? Number(s.properties?.lineId) : null);
    });
    map.on('mousedown', 'lx-spots', (e: MapMouseEvent & { features?: any[] }) => {
      if (S.current.tool !== 'nav' || !e.features?.[0]) return;
      e.preventDefault(); drag = { kind: 'spot', lineId: Number(e.features[0].properties.lineId), moved: false };
      map.getCanvas().style.cursor = 'grabbing';
    });
    map.on('mousedown', (e) => {
      const st = S.current; const fit = st.plan.data.fits[String(st.level)];
      if (st.tool !== 'fit' || !fit || drag) return;
      e.preventDefault(); drag = { kind: 'fit', start: e.lngLat, base: fit };
      map.getCanvas().style.cursor = 'grabbing';
    });
    map.on('mousemove', (e) => {
      const st = S.current;
      if (drag?.kind === 'spot') {
        const d = drag; d.moved = true;
        const nx = st.plan.data.spots.map((s) => (s.lineId === d.lineId ? { ...s, lng: e.lngLat.lng, lat: e.lngLat.lat } : s));
        S.current.plan = { ...st.plan, data: { ...st.plan.data, spots: nx } }; push();
        return;
      }
      if (drag?.kind === 'fit') {
        const d = drag; const nf = { ...d.base, lng: d.base.lng + e.lngLat.lng - d.start.lng, lat: d.base.lat + e.lngLat.lat - d.start.lat };
        S.current.plan = { ...st.plan, data: { ...st.plan.data, fits: { ...st.plan.data.fits, [String(st.level)]: nf } } }; push();
        return;
      }
      const hot = st.tool === 'nav' && map.getLayer('lx-spots') && map.queryRenderedFeatures(e.point, { layers: ['lx-spots', ...(st.cands?.length ? ['lx-cand-fill'] : [])] }).length > 0;
      map.getCanvas().style.cursor = st.tool === 'fit' ? 'grab' : st.tool === 'pick' || st.tool === 'place' ? 'crosshair' : hot ? 'pointer' : '';
    });
    map.on('mouseup', () => {
      const d = drag; drag = null; if (!d) return;
      map.getCanvas().style.cursor = '';
      const st = S.current;
      if (d.kind === 'spot') {
        const s = st.plan.data.spots.find((x) => x.lineId === d.lineId);
        if (d.moved && s) upd((x) => ({ ...x, spots: x.spots.map((y) => (y.lineId === s.lineId ? { ...y, lng: s.lng, lat: s.lat } : y)) }), `Poste ${posteOf(s.lineId)?.ext ?? s.lineId} déplacé`);
        else setSel(d.lineId);
      } else {
        const f = st.plan.data.fits[String(st.level)];
        upd((x) => ({ ...x, fits: { ...x.fits, [String(st.level)]: f } }), `Plan d’évacuation recalé (${levelLong(st.level).toLowerCase()})`);
      }
    });
    return () => { try { drawRef.current?.stop(); } catch { /* carte déjà retirée */ } drawRef.current = null; map.remove(); mapRef.current = null; };
  }, [sites, night]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tout changement d'état se reporte sur la carte.
  useEffect(() => { if (ready) push(); }, [ready, all, siteKey, level, view, postes, sel, cands, push]);

  // Une fois le bâtiment choisi, la carte reste sur le site : pas de ville entière à
  // charger. Le cadre se libère le temps de chercher ou de changer de bâtiment.
  useEffect(() => {
    const map = mapRef.current; if (!map || !ready) return;
    const f = plan.footprint;
    const mask = map.getSource('lx-mask') as GeoJSONSource | undefined;
    if (f && !choose && tool !== 'pick') {
      const [sw, ne] = paddedBounds(f, 140); const [isw, ine] = paddedBounds(f, 30);
      map.setMaxBounds([sw, ne]); map.setMinZoom(16.5);
      mask?.setData(fc([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [
        [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]],
        [isw, [isw[0], ine[1]], ine, [ine[0], isw[1]], isw], // sens inverse : c'est un trou
      ] } }]));
    } else {
      map.setMaxBounds(null); map.setMinZoom(0);
      mask?.setData(fc([]));
    }
  }, [ready, plan.footprint, choose, tool]);

  // Passage 3D / à plat.
  useEffect(() => {
    const map = mapRef.current; if (!map || !ready) return;
    map.easeTo(view === '3d' ? { pitch: 58, bearing: -24, duration: still() ? 0 : 900 } : { pitch: 0, bearing: 0, duration: still() ? 0 : 900 });
    if (view === '3d') setTool((t) => (t === 'pick' ? t : 'nav'));
  }, [view, ready]);

  // Pièces du niveau dans l'outil de dessin (à plat seulement).
  useEffect(() => {
    const draw = drawRef.current; if (!draw || !ready) return;
    const key = view === '2d' ? `${siteKey}|${level}` : '';
    if (drawKey.current !== key) {
      silent.current = true;
      try {
        draw.setMode('static'); draw.clear();
        if (key) draw.addFeatures(plan.data.rooms.filter((r) => r.level === level).map((r) => ({ id: r.id, type: 'Feature', geometry: { type: 'Polygon', coordinates: [r.ring] }, properties: { mode: 'polygon' } })) as any);
      } finally { silent.current = false; }
      drawKey.current = key;
    }
    draw.setMode(view === '2d' && tool === 'rect' ? 'rectangle' : view === '2d' && tool === 'poly' ? 'polygon' : view === '2d' && tool === 'edit' ? 'select' : 'static');
  }, [ready, siteKey, level, view, tool, plan.data.rooms]);

  // Postes hors ligne : le halo respire pour se voir de loin.
  useEffect(() => {
    const map = mapRef.current; if (!map || !ready || still()) return;
    let t = 0;
    const iv = setInterval(() => {
      if (!map.getLayer('lx-spots-halo')) return;
      t += 0.16; const r = 15 + Math.sin(t) * 5;
      map.setPaintProperty('lx-spots-halo', 'circle-radius', ['case', ['==', ['get', 'color'], PAL(S.current.night).off], r + 4, 15]);
    }, 70);
    return () => clearInterval(iv);
  }, [ready]);

  // Fiche du poste choisi, accrochée à son point.
  useEffect(() => {
    const map = mapRef.current;
    const s = sel === null ? null : plan.data.spots.find((x) => x.lineId === sel && (view === '3d' || x.level === level));
    if (!map || !s) { setSelPos(null); return; }
    const place = () => { const p = map.project([s.lng, s.lat]); setSelPos({ x: p.x, y: p.y }); };
    place(); map.on('move', place);
    return () => { map.off('move', place); };
  }, [sel, plan.data.spots, level, view, ready]);

  // Sans bâtiment : la carte part sur la ville du client.
  useEffect(() => {
    if (!ready || plan.footprint || plan.lng != null || city.trim().length < 3) return;
    api<{ adresses: Adresse[] }>(`/clients/${id}/locaux/adresses?q=${encodeURIComponent(city)}`).then((r) => {
      const a = r.adresses[0]; if (a) mapRef.current?.flyTo({ center: [a.lng, a.lat], zoom: 14, duration: still() ? 0 : 1600 });
    }).catch(() => null);
  }, [ready, city, id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Recherche d'adresse.
  useEffect(() => {
    if (!choose || q.trim().length < 3 || q === addr?.label) { setAdresses(null); return; }
    const t = setTimeout(() => {
      setSearching(true);
      api<{ adresses: Adresse[] }>(`/clients/${id}/locaux/adresses?q=${encodeURIComponent(q.trim())}`).then((r) => setAdresses(r.adresses)).catch((e) => say(e.message)).finally(() => setSearching(false));
    }, 350);
    return () => clearTimeout(t);
  }, [q, choose, id, say, addr]);

  function pickAddress(a: Adresse) {
    setAddr(a); setQ(a.label); setAdresses(null);
    mapRef.current?.flyTo({ center: [a.lng, a.lat], zoom: 18.4, duration: still() ? 0 : 1500 });
    findBuildings({ banKey: a.banKey, lng: a.lng, lat: a.lat });
  }

  function switchSite(k: string) {
    if (k === siteKey) return;
    flush();
    const p = allRef.current[k];
    setSiteKey(k); setSel(null); setTool('nav'); setCands(null); setGuess(null); setAddr(null);
    setChoose(!p?.footprint); setLevel(p?.data.occupied[0] ?? 0); setQ(city);
    setTimeout(() => frame(p?.footprint ?? null), 30);
  }

  function setLevels(n: number) {
    n = Math.max(1, Math.min(80, n));
    commit((p) => {
      const keep = (l: number) => l < n;
      const occ = p.data.occupied.filter(keep);
      return { ...p, levels: n, images: p.images.filter((i) => keep(i.level)), data: { ...p.data, occupied: occ.length ? occ : [0], rooms: p.data.rooms.filter((r) => keep(r.level)), spots: p.data.spots.filter((s) => keep(s.level)), fits: Object.fromEntries(Object.entries(p.data.fits).filter(([l]) => keep(+l))) } };
    }, `Niveaux du bâtiment : ${n}`);
    setLevel((l) => Math.min(l, n - 1));
  }
  function toggleOcc(l: number) {
    const on = plan.data.occupied.includes(l);
    if (on && plan.data.occupied.length === 1) return;
    upd((d) => ({ ...d, occupied: on ? d.occupied.filter((x) => x !== l) : [...d.occupied, l].sort((a, b) => a - b) }), `${levelLong(l)} ${on ? 'retiré des' : 'ajouté aux'} niveaux occupés`);
  }

  async function upload(file: File) {
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) { say('Choisis une photo (JPEG, PNG ou WebP)'); return; }
    setUpBusy(true);
    try {
      await flush();
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
      const blob = await new Promise<Blob>((ok, ko) => cv.toBlob((b) => (b ? ok(b) : ko(new Error('image illisible'))), 'image/jpeg', 0.86));
      const lv = S.current.level; const key = S.current.siteKey;
      const r = await fetch(`/api/clients/${id}/locaux/${encodeURIComponent(key)}/plans/${lv}`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: blob });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || 'envoi refusé');
      const j = await r.json() as { level: number; v: number };
      const ratio = cv.height / cv.width; const mc = mapRef.current?.getCenter();
      commit((p) => {
        const old = p.data.fits[String(lv)];
        const fit = old ? { ...old, ratio } : initialFit(p.footprint, { lng: mc?.lng ?? p.lng ?? 0, lat: mc?.lat ?? p.lat ?? 0 }, ratio);
        return { ...p, images: [...p.images.filter((i) => i.level !== lv), { level: lv, v: j.v }], data: { ...p.data, fits: { ...p.data.fits, [String(lv)]: fit } } };
      });
      setView('2d'); setTool('fit');
      say(`Plan du ${levelLong(lv).toLowerCase()} importé, cale-le sur le bâtiment`);
    } catch (e: any) { say(`Échec : ${e.message}`); }
    setUpBusy(false);
    if (fileRef.current) fileRef.current.value = '';
  }
  async function dropImage() {
    const lv = level;
    try {
      await api(`/clients/${id}/locaux/${encodeURIComponent(siteKey)}/plans/${lv}`, { method: 'DELETE' });
      commit((p) => ({ ...p, images: p.images.filter((i) => i.level !== lv), data: { ...p.data, fits: Object.fromEntries(Object.entries(p.data.fits).filter(([l]) => +l !== lv)) } }));
      if (tool === 'fit') setTool('nav');
    } catch (e: any) { say(e.message); }
  }
  const setFit = (patch: Partial<Fit>, msg = true) => upd((d) => ({ ...d, fits: { ...d.fits, [String(level)]: { ...d.fits[String(level)], ...patch } } }), msg ? `Plan d’évacuation recalé (${levelLong(level).toLowerCase()})` : undefined);

  async function eraseAll() {
    if (saveT.current) { clearTimeout(saveT.current); saveT.current = null; }
    pending.current = [];
    try {
      await api(`/clients/${id}/locaux/${encodeURIComponent(siteKey)}`, { method: 'DELETE' });
      setAll((a) => { const n = { ...a }; delete n[siteKey]; allRef.current = n; return n; });
      setErase(false); setChoose(true); setLevel(0); setSel(null); setView('2d'); setStatus('idle'); setAddr(null); setQ(city); setGuess(null);
      say('Plan effacé');
    } catch (e: any) { say(e.message); }
  }

  function locate(lineId: number) {
    const map = mapRef.current; const x = posteOf(lineId);
    const s = plan.data.spots.find((y) => y.lineId === lineId);
    setFind('');
    if (!s) { setView('2d'); setArmed(lineId); setTool('place'); say(`Poste ${x?.ext ?? ''} : clique à son emplacement sur le plan`); return; }
    setLevel(s.level); setSel(lineId);
    if (!map) return;
    map.flyTo({ center: [s.lng, s.lat], zoom: Math.max(map.getZoom(), 19.6), duration: still() ? 0 : 1100 });
    const el = document.createElement('div'); el.className = 'lxping';
    const mk = new maplibregl.Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(map);
    setTimeout(() => mk.remove(), 2600);
  }

  const phones = useMemo(() => postes.filter((p) => p.deviceId), [postes]);
  const placedIds = useMemo(() => new Set(plan.data.spots.map((s) => s.lineId)), [plan.data.spots]);
  const toPlace = phones.filter((p) => !placedIds.has(p.lineId));
  const here = plan.data.spots.filter((s) => s.level === level).map((s) => ({ s, p: posteOf(s.lineId) }));
  const elsewhere = plan.data.spots.length - here.length;
  const lvRooms = plan.data.rooms.filter((r) => r.level === level);
  const img = plan.images.find((i) => i.level === level);
  const fit = plan.data.fits[String(level)];
  const found = useMemo(() => {
    const n = find.trim().toLowerCase(); if (!n) return [];
    return phones.filter((p) => `${p.ext} ${p.who} ${p.mac}`.toLowerCase().includes(n)).slice(0, 7);
  }, [find, phones]);
  const selP = sel === null ? undefined : posteOf(sel);
  const selS = sel === null ? undefined : plan.data.spots.find((s) => s.lineId === sel);
  const levels = Array.from({ length: plan.levels }, (_, i) => plan.levels - 1 - i);
  const has = !!plan.footprint;

  if (loadErr) return <p className="err">{loadErr}</p>;
  if (!sites) return <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture des plans…</p>;

  return (
    <div className="lx">
      <div className={`lxm t-${tool} v-${view}`}
        onDragOver={(e) => { if (e.dataTransfer.types.includes(LINE_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
        onDrop={(e) => {
          const v = e.dataTransfer.getData(LINE_MIME); const map = mapRef.current; const r = box.current?.getBoundingClientRect();
          if (!v || !map || !r) return;
          e.preventDefault(); placeSpot(Number(v), map.unproject([e.clientX - r.left, e.clientY - r.top]));
        }}>
        <div ref={box} className="lxc" />

        <div className="lxbar">
          <span className="lxseg lxglass" role="group" aria-label="Vue">
            <span className="lxsp" style={{ transform: `translateX(${view === '3d' ? 0 : 100}%)` }} aria-hidden="true" />
            <button className={view === '3d' ? 'on' : ''} aria-pressed={view === '3d'} onClick={() => setView('3d')} disabled={!has}><Box size={15} />3D</button>
            <button className={view === '2d' ? 'on' : ''} aria-pressed={view === '2d'} onClick={() => setView('2d')}><MapIcon size={15} />Plan</button>
          </span>
          {view === '2d' && has && (
            <span className="lxtools lxglass" role="toolbar" aria-label="Outils">
              {([['nav', Hand, 'Naviguer'], ['rect', Square, 'Pièce rectangulaire'], ['poly', Pentagon, 'Pièce de forme libre'], ['edit', MousePointer2, 'Modifier les pièces']] as const).map(([t, I, l]) => (
                <button key={t} className={tool === t ? 'on' : ''} aria-pressed={tool === t} title={l} aria-label={l} onClick={() => { setTool(t); setArmed(null); }}><I size={16} /></button>))}
              {fit && <button className={tool === 'fit' ? 'on' : ''} aria-pressed={tool === 'fit'} title="Caler le plan d’évacuation" aria-label="Caler le plan d’évacuation" onClick={() => setTool(tool === 'fit' ? 'nav' : 'fit')}><Move size={16} /></button>}
            </span>)}
          <label className="lxfind lxglass">
            <Search size={15} />
            <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Trouver un poste" aria-label="Trouver un poste"
              onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) locate(found[0].lineId); if (e.key === 'Escape') setFind(''); }} />
            {found.length > 0 && <span className="lxfl">{found.map((p) => (
              <button key={p.lineId} onMouseDown={(e) => { e.preventDefault(); locate(p.lineId); }}>
                <span className={`dot ${p.st}`} /><b className="mono">{p.ext}</b><span>{p.who}</span>
                <small>{placedIds.has(p.lineId) ? levelShort(plan.data.spots.find((s) => s.lineId === p.lineId)!.level) : 'Non placé'}</small>
              </button>))}</span>}
          </label>
          <span className={`${status === 'saving' || status === 'error' || status === 'saved' ? 'lxst lxglass' : ''} s-${status}`} role="status">
            {status === 'saving' ? <><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={14} /></span>Enregistrement</> : status === 'error' ? <><TriangleAlert size={14} />Non enregistré</> : status === 'saved' ? <><Check size={14} />Enregistré</> : null}
          </span>
        </div>

        {has && plan.levels > 1 && (
          <nav className="lxel lxglass" aria-label="Niveaux">
            <span className="lxpill" aria-hidden="true" style={{ transform: `translateY(${levels.indexOf(level) * 38}px)` }} />
            {levels.map((l) => {
              const n = plan.data.spots.filter((s) => s.level === l).length;
              return (
                <button key={l} className={`${l === level ? 'on' : ''} ${plan.data.occupied.includes(l) ? 'occ' : ''}`} aria-current={l === level ? 'true' : undefined} title={levelLong(l)} onClick={() => setLevel(l)}>
                  {levelShort(l)}{n > 0 && <i>{n}</i>}
                </button>);
            })}
          </nav>)}

        {(tool === 'pick' || tool === 'place' || candBusy || (cands && cands.length > 1)) && (
          <div className="lxhint lxglass" role="status">
            {candBusy ? <><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={15} /></span>Recherche du bâtiment</>
              : tool === 'pick' ? <><Crosshair size={15} />Clique sur le bâtiment</>
              : tool === 'place' ? <><Crosshair size={15} />Poste {armed !== null ? extOf(armed) : ''} : clique à son emplacement</>
              : <><Building2 size={15} />{cands!.length} bâtiments à cette adresse : choisis le bon</>}
            {(tool === 'pick' || tool === 'place') && <button className="ib" aria-label="Annuler" onClick={() => { setTool('nav'); setArmed(null); }}><X size={14} /></button>}
          </div>)}

        {selPos && selP && selS && (
          <div className="lxpop lxglass" style={{ left: selPos.x, top: selPos.y }} role="dialog" aria-label={`Poste ${selP.ext}`}>
            <div className="lxph"><b className="mono">{selP.ext}</b><span>{selP.who}</span><button className="ib" aria-label="Fermer" onClick={() => setSel(null)}><X size={14} /></button></div>
            <span className="st"><span className={`dot ${selP.st}`} />{STATE[selP.st]}{selP.detail && selP.st !== 'ok' ? ` · ${selP.detail}` : ''}</span>
            <small className="mono">{[selP.model, selP.mac].filter(Boolean).join(' · ')}</small>
            <small>{levelLong(selS.level)}</small>
            <div className="lxpa">
              <button className="btn sm2" onClick={() => onPoste(selP.ext)}><Phone size={14} />Fiche du poste</button>
              <button className="ib" title="Déplacer" aria-label="Déplacer" onClick={() => { setView('2d'); setLevel(selS.level); setArmed(selP.lineId); setTool('place'); }}><Move size={14} /></button>
              <button className="ib" title="Retirer du plan" aria-label="Retirer du plan" onClick={() => { upd((d) => ({ ...d, spots: d.spots.filter((s) => s.lineId !== selP.lineId) }), `Poste ${selP.ext} retiré du plan`); setSel(null); }}><Trash2 size={14} /></button>
            </div>
          </div>)}
      </div>

      <aside className="lxs" aria-label="Plan des locaux">
        {sites.length > 1 && (
          <section className="lxsec"><h3 aria-level={2}><Building2 size={15} />Site</h3>
            <div className="lxchips">{sites.map((s) => <button key={s.key} className={`chip2 ${s.key === siteKey ? 'on' : ''}`} onClick={() => switchSite(s.key)}>{s.name}{all[s.key]?.footprint && <Check size={13} />}</button>)}</div>
          </section>)}

        <section className="lxsec">
          <h3 aria-level={2}><Building2 size={15} />Bâtiment{has && !choose && <button className="lxlink" onClick={() => { setChoose(true); setQ(plan.address ?? city); setAddr(null); }}>Changer</button>}</h3>
          {has && !choose ? (
            <div className="lxbat">
              <b>{plan.address ?? 'Bâtiment désigné sur la carte'}</b>
              <span className="lxtags">{plan.heightM !== null && <span className="tag2">{hm(plan.heightM)}</span>}<span className="tag2">{plan.levels} niveau{plan.levels > 1 ? 'x' : ''}</span>{plan.rnbId && <span className="tag2 mono" title="Identifiant du Référentiel National des Bâtiments">RNB {plan.rnbId}</span>}</span>
              <button className="btn sm2" onClick={() => frame(plan.footprint)}><LocateFixed size={14} />Recentrer</button>
            </div>
          ) : (<>
            <label className="lxin"><Search size={15} /><input className="in" value={q} onChange={(e) => { setQ(e.target.value); setAddr(null); }} placeholder="Adresse du site" aria-label="Adresse du site" autoFocus />
              {searching && <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={14} /></span>}</label>
            {adresses && adresses.length > 0 && <div className="lxres">{adresses.map((a) => (
              <button key={a.banKey} onClick={() => pickAddress(a)}><span>{a.label}</span>{a.type !== 'housenumber' && <small>Sans numéro</small>}</button>))}</div>}
            {adresses && adresses.length === 0 && <p className="mute lxsm">Aucune adresse trouvée.</p>}
            {cands && cands.length > 1 && <div className="lxres">{cands.map((b, i) => (
              <button key={b.rnbId} onClick={() => chooseBuilding(b)}><span>{b.adresses[0] ?? `Bâtiment ${i + 1}`}</span><small>{[hm(b.heightM), b.usage].filter(Boolean).join(' · ')}</small></button>))}</div>}
            <div className="lxrow">
              <button className={`btn sm2 ${tool === 'pick' ? 'on' : ''}`} onClick={() => setTool(tool === 'pick' ? 'nav' : 'pick')}><Crosshair size={14} />Désigner sur la carte</button>
              {has && <button className="btn sm2" onClick={() => { setChoose(false); setCands(null); setTool('nav'); }}>Annuler</button>}
            </div>
          </>)}
        </section>

        {has && (<>
          <section className="lxsec">
            <h3 aria-level={2}><Layers size={15} />Niveaux<Help align="end" label="À propos des niveaux" text={guess && guess.source !== 'bdtopo'
              ? `Nombre estimé d’après la hauteur du bâtiment (${hm(guess.heightM) || 'inconnue'}). Corrige-le si besoin, puis coche les niveaux où se trouve le client.`
              : 'Coche les niveaux où se trouve le client : ce sont eux qui apparaissent avec leurs pièces et leurs postes en 3D.'} /></h3>
            <div className="lxstep">
              <button className="ib" aria-label="Un niveau de moins" disabled={plan.levels <= 1} onClick={() => setLevels(plan.levels - 1)}><Minus size={15} /></button>
              <b className="num">{plan.levels}</b><span>niveau{plan.levels > 1 ? 'x' : ''}</span>
              <button className="ib" aria-label="Un niveau de plus" disabled={plan.levels >= 80} onClick={() => setLevels(plan.levels + 1)}><Plus size={15} /></button>
            </div>
            <div className="lxchips">{Array.from({ length: plan.levels }, (_, l) => (
              <button key={l} className={`chip2 ${plan.data.occupied.includes(l) ? 'on' : ''} ${l === level ? 'cur' : ''}`} aria-pressed={plan.data.occupied.includes(l)} onClick={() => toggleOcc(l)} onDoubleClick={() => setLevel(l)} title={levelLong(l)}>
                {levelShort(l)}{plan.data.occupied.includes(l) && <Check size={12} />}</button>))}</div>
          </section>

          <section className="lxsec">
            <h3 aria-level={2}><ImagePlus size={15} />Plan d’évacuation<small>{levelLong(level)}</small></h3>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
            {!img ? (
              <button className="lxdrop" disabled={upBusy} onClick={() => fileRef.current?.click()}
                onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
                onDrop={(e) => { const f = e.dataTransfer.files?.[0]; if (f) { e.preventDefault(); upload(f); } }}>
                {upBusy ? <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={18} /></span> : <ImagePlus size={18} />}<span>Importer la photo</span>
              </button>
            ) : (<>
              <div className="lxrow">
                <button className={`btn sm2 ${tool === 'fit' ? 'on' : ''}`} onClick={() => { setView('2d'); setTool(tool === 'fit' ? 'nav' : 'fit'); }}><Move size={14} />Caler</button>
                <button className="btn sm2" disabled={upBusy} onClick={() => fileRef.current?.click()}>{upBusy ? <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={14} /></span> : <ImagePlus size={14} />}Remplacer</button>
                <button className="ib" title="Retirer le plan" aria-label="Retirer le plan" onClick={dropImage}><Trash2 size={14} /></button>
              </div>
              {fit && (tool === 'fit' || view === '2d') && (
                <div className="lxfit">
                  <label><span>Rotation</span><button className="ib" aria-label="Tourner de 90° à gauche" onClick={() => setFit({ rot: (fit.rot + 270) % 360 })}><RotateCcw size={14} /></button>
                    <input type="range" min={0} max={359} step={0.5} value={fit.rot} onChange={(e) => setFit({ rot: +e.target.value }, false)} onPointerUp={() => setFit({}, true)} aria-label="Rotation" />
                    <button className="ib" aria-label="Tourner de 90° à droite" onClick={() => setFit({ rot: (fit.rot + 90) % 360 })}><RotateCw size={14} /></button></label>
                  <label><span>Taille</span><input type="range" min={0} max={1} step={0.001} value={Math.log(fit.w / 4) / Math.log(400 / 4)} onChange={(e) => setFit({ w: 4 * (400 / 4) ** +e.target.value }, false)} onPointerUp={() => setFit({}, true)} aria-label="Taille" /><small className="num">{Math.round(fit.w)} m</small></label>
                  <label><span>Opacité</span><input type="range" min={0.1} max={1} step={0.01} value={fit.opacity} onChange={(e) => setFit({ opacity: +e.target.value }, false)} aria-label="Opacité" /><Eye size={14} /></label>
                </div>)}
            </>)}
          </section>

          <section className="lxsec">
            <h3 aria-level={2}><Square size={15} />Pièces<small>{levelLong(level)}</small></h3>
            <div className="lxrow">
              <button className={`btn sm2 ${tool === 'rect' ? 'on' : ''}`} onClick={() => { setView('2d'); setTool(tool === 'rect' ? 'nav' : 'rect'); }}><Square size={14} />Rectangle</button>
              <button className={`btn sm2 ${tool === 'poly' ? 'on' : ''}`} onClick={() => { setView('2d'); setTool(tool === 'poly' ? 'nav' : 'poly'); }}><Pentagon size={14} />Forme libre</button>
              {lvRooms.length > 0 && <button className={`ib ${tool === 'edit' ? 'on' : ''}`} title="Modifier les pièces" aria-label="Modifier les pièces" onClick={() => { setView('2d'); setTool(tool === 'edit' ? 'nav' : 'edit'); }}><MousePointer2 size={14} /></button>}
            </div>
            {lvRooms.length > 0 && <div className="lxrooms">{lvRooms.map((r) => (
              <RoomRow key={r.id} r={r} focus={fresh === r.id} onFocused={() => setFresh(null)}
                onName={(name) => upd((d) => ({ ...d, rooms: d.rooms.map((x) => (x.id === r.id ? { ...x, name } : x)) }), `Pièce renommée : ${r.name} en ${name}`)}
                onDel={() => {
                  silent.current = true; try { if (drawRef.current?.hasFeature(r.id)) drawRef.current.removeFeatures([r.id]); } finally { silent.current = false; }
                  upd((d) => ({ ...d, rooms: d.rooms.filter((x) => x.id !== r.id) }), `Pièce supprimée : ${r.name}`);
                }} />))}</div>}
          </section>

          <section className="lxsec">
            <h3 aria-level={2}><Phone size={15} />Postes<small>{plan.data.spots.length} / {phones.length} placés</small></h3>
            {toPlace.length > 0 && (<>
              <p className="lxlab">À placer</p>
              <div className="lxchips">{toPlace.map((p) => (
                <button key={p.lineId} draggable className={`pchip ${armed === p.lineId ? 'on' : ''}`} title={`${p.who} : glisse-le sur le plan`}
                  onDragStart={(e) => { e.dataTransfer.setData(LINE_MIME, String(p.lineId)); e.dataTransfer.effectAllowed = 'move'; if (view !== '2d') setView('2d'); }}
                  onClick={() => { const on = armed === p.lineId; setArmed(on ? null : p.lineId); setTool(on ? 'nav' : 'place'); if (!on) setView('2d'); }}>
                  <span className={`dot ${p.st}`} /><b className="mono">{p.ext}</b><span>{p.who}</span>
                </button>))}</div>
            </>)}
            {here.length > 0 && (<>
              <p className="lxlab">{levelLong(level)}</p>
              <div className="lxlist">{here.map(({ s, p }) => (
                <div key={s.lineId} className={`lxli ${sel === s.lineId ? 'on' : ''}`}>
                  <button onClick={() => locate(s.lineId)}><span className={`dot ${p?.st ?? ''}`} /><b className="mono">{p?.ext ?? s.lineId}</b><span>{p?.who ?? 'Ligne supprimée'}</span></button>
                  <button className="ib" aria-label="Retirer du plan" title="Retirer du plan" onClick={() => upd((d) => ({ ...d, spots: d.spots.filter((x) => x.lineId !== s.lineId) }), `Poste ${p?.ext ?? s.lineId} retiré du plan`)}><X size={13} /></button>
                </div>))}</div>
            </>)}
            {elsewhere > 0 && <p className="mute lxsm">{elsewhere} poste{elsewhere > 1 ? 's' : ''} sur d’autres niveaux.</p>}
            {phones.length === 0 && <p className="mute lxsm">Aucun poste sur ce client.</p>}
          </section>

          <section className="lxsec lxfoot">
            {plan.updatedBy && <small className="mute">Modifié par {plan.updatedBy}{plan.updatedAt ? ` le ${new Date(plan.updatedAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}</small>}
            {erase
              ? <span className="lxrow"><button className="btn sm2 danger" onClick={eraseAll}><Trash2 size={14} />Effacer tout le plan</button><button className="btn sm2" onClick={() => setErase(false)}>Garder</button></span>
              : <button className="lxlink danger" onClick={() => { setErase(true); setTimeout(() => setErase(false), 5000); }}>Effacer le plan</button>}
          </section>
        </>)}
      </aside>
    </div>
  );
}

function RoomRow({ r, focus, onFocused, onName, onDel }: { r: Room; focus: boolean; onFocused: () => void; onName: (n: string) => void; onDel: () => void }) {
  const [v, setV] = useState(r.name);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => setV(r.name), [r.name]);
  useEffect(() => { if (focus) { ref.current?.focus(); ref.current?.select(); onFocused(); } }, [focus, onFocused]);
  const done = () => { const n = v.trim().slice(0, 60); if (n && n !== r.name) onName(n); else setV(r.name); };
  return (
    <div className="lxroom">
      <span className="sw" style={{ background: roomColor(r.name) }} />
      <input ref={ref} className="in" value={v} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setV(r.name); (e.target as HTMLInputElement).blur(); } }} aria-label="Nom de la pièce" maxLength={60} />
      <button className="ib" aria-label={`Supprimer ${r.name}`} title="Supprimer" onClick={onDel}><Trash2 size={13} /></button>
    </div>
  );
}
