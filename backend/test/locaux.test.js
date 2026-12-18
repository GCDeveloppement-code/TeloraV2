// BETA Locaux : lecture des données publiques, nettoyage du plan et enregistrement.
// Lancer après `npm run build`.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const geo = require('../dist/locaux/geo.js');
const { sanitize, sniffImage, cleanFootprint } = require('../dist/locaux/plan.js');
const { LocauxService, levelName } = require('../dist/locaux/locaux.service.js');

const SQ = [[-0.5586, 47.4681], [-0.5580, 47.4681], [-0.5580, 47.4685], [-0.5586, 47.4685]];

test('géocodage BAN : clé d’interopérabilité et point', () => {
  const r = geo.parseGeocode({ features: [{ geometry: { coordinates: [-0.558072, 47.468233] }, properties: { label: '8 Boulevard du Roi René 49100 Angers', id: '49007_6980_00008', type: 'housenumber', score: 0.97 } }, { properties: {} }] });
  assert.equal(r.length, 1);
  assert.equal(r[0].banKey, '49007_6980_00008');
  assert.equal(r[0].lat, 47.468233);
});

test('RNB : contour fermé, identifiant BD TOPO, adresses lisibles, démolis écartés', () => {
  const rows = geo.parseRnb({ next: null, results: [
    { rnb_id: '1D7APKHJ1DZM', status: 'constructed', is_active: true, shape: { type: 'MultiPolygon', coordinates: [[SQ]] },
      addresses: [{ street_number: '8', street: 'Boulevard du Roi René', city_zipcode: '49100', city_name: 'Angers' }],
      ext_ids: [{ source: 'bdnb', id: 'x' }, { source: 'bdtopo', id: 'BATIMENT0000000313197660' }] },
    { rnb_id: 'OLD', status: 'demolished', shape: { type: 'Polygon', coordinates: [SQ] } },
    { rnb_id: 'NOSHAPE', status: 'constructed', shape: null },
  ] });
  assert.equal(rows.length, 1);
  const b = rows[0];
  assert.equal(b.bdtopoId, 'BATIMENT0000000313197660');
  assert.deepEqual(b.adresses, ['8 Boulevard du Roi René, 49100 Angers']);
  const ring = b.footprint.coordinates[0][0];
  assert.deepEqual(ring[0], ring[ring.length - 1], 'anneau refermé');
});

test('clic sur la carte : bâtiment qui contient le point, sinon le plus proche', () => {
  const a = { rnbId: 'A', footprint: geo.toFootprint({ type: 'Polygon', coordinates: [SQ] }) };
  const far = SQ.map(([x, y]) => [x + 0.01, y]);
  const b = { rnbId: 'B', footprint: geo.toFootprint({ type: 'Polygon', coordinates: [far] }) };
  assert.deepEqual(geo.pickAt([b, a], { lng: -0.5583, lat: 47.4683 }).map((x) => x.rnbId), ['A']);
  assert.deepEqual(geo.pickAt([b, a], { lng: -0.5590, lat: 47.4683 }).map((x) => x.rnbId), ['A']);
});

test('niveaux : l’étage BD TOPO n’est gardé que s’il colle à la hauteur', () => {
  assert.deepEqual(geo.guessLevels(11.6, 1), { levels: 4, source: 'hauteur' }, '11,6 m pour 1 étage : faux, on repart de la hauteur');
  assert.deepEqual(geo.guessLevels(24.5, 7), { levels: 7, source: 'bdtopo' });
  assert.deepEqual(geo.guessLevels(null, null), { levels: 1, source: 'defaut' });
  assert.deepEqual(geo.guessLevels(9.2, 1, true), { levels: 1, source: 'bdtopo' }, 'un atelier haut reste de plain-pied');
  assert.equal(geo.parseBdtopo({ features: [{ properties: { cleabs: 'B1', hauteur: 9.24, nombre_d_etages: null, usage_1: 'Industriel' } }] }, 'B1').heightM, 9.2);
  assert.equal(geo.parseBdtopo({ features: [] }, 'B1'), null);
});

test('plan : seul ce qui est valable est gardé', () => {
  const d = sanitize({
    occupied: [2, 2, 9, 'x', 0],
    rooms: [{ id: 'r1', level: 1, name: ' Bureau 2 ', ring: [...SQ, SQ[0]] }, { id: 'bad id!', level: 0, ring: SQ }, { id: 'r3', level: 5, ring: SQ }],
    spots: [{ lineId: 12, level: 0, lng: -0.5583, lat: 47.4683 }, { lineId: 12, level: 1, lng: 0, lat: 0 }, { lineId: -1, level: 0, lng: 0, lat: 0 }],
    fits: { 1: { lng: -0.5583, lat: 47.4683, rot: -30, w: 40, ratio: 0.7, opacity: 3 }, 9: { lng: 0, lat: 0, rot: 0, w: 1, ratio: 1, opacity: 1 } },
    pirate: true,
  }, 3);
  assert.deepEqual(d.occupied, [0, 2]);
  assert.deepEqual(d.rooms.map((r) => [r.id, r.name]), [['r1', 'Bureau 2']]);
  assert.deepEqual(d.spots.map((s) => s.lineId), [12], 'une ligne n’est placée qu’une fois');
  assert.deepEqual(Object.keys(d.fits), ['1']);
  assert.equal(d.fits['1'].rot, 330); assert.equal(d.fits['1'].opacity, 1);
  assert.equal(d.pirate, undefined);
  assert.throws(() => cleanFootprint({ type: 'Point', coordinates: [0, 0] }), /illisible/);
});

test('images : JPEG, PNG et WebP reconnus, le reste refusé', () => {
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg');
  assert.equal(sniffImage(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)])), 'image/png');
  assert.equal(sniffImage(Buffer.from('RIFF0000WEBPVP8 ')), 'image/webp');
  assert.equal(sniffImage(Buffer.from('<svg onload=alert(1)>')), null);
  assert.equal(levelName(0), 'rez-de-chaussée'); assert.equal(levelName(1), '1er étage'); assert.equal(levelName(3), '3e étage');
});

const { fakeLocauxDb: fakePrisma } = require('./fake-locaux.js');
const GC = { id: 'gc', name: 'Dylan', kind: 'GC', partnerId: null };
const CLIENTS = { c1: { id: 'c1', city: 'Angers', partnerId: 'p1', meta: null }, c2: { id: 'c2', city: 'Cholet', partnerId: 'p1', meta: { sites: [{ id: 's-a', name: 'Siège' }, { id: 's-b', name: 'Atelier' }] } } };
function setup() {
  const db = fakePrisma(); const log = [];
  const s = new LocauxService(db, { get: async (_u, id) => { if (!CLIENTS[id]) throw Object.assign(new Error('404'), { status: 404 }); return CLIENTS[id]; } }, { log: async (e) => log.push(`${e.action} | ${e.target}`) });
  return { s, db, log };
}
const FOOT = { type: 'MultiPolygon', coordinates: [[[...SQ, SQ[0]]]] };

test('enregistrer, réduire les niveaux, effacer : tout est tracé', async () => {
  const { s, db, log } = setup();
  const sites = await s.get(GC, 'c2');
  assert.deepEqual(sites.sites.map((x) => x.key), ['s-a', 's-b']);
  await assert.rejects(s.save(GC, 'c2', 'main', { levels: 1, data: {} }, ''), /Site introuvable/);
  const v = await s.save(GC, 'c1', 'main', { address: '8 Boulevard du Roi René', rnbId: '1D7APKHJ1DZM', footprint: FOOT, heightM: 11.6, levels: 4,
    data: { occupied: [2], rooms: [], spots: [{ lineId: 3, level: 2, lng: -0.5583, lat: 47.4683 }], fits: {} }, changes: ['Bâtiment choisi', 'Poste 101 placé'] }, '');
  assert.equal(v.levels, 4); assert.deepEqual(v.data.occupied, [2]);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]);
  await s.putImage(GC, 'c1', 'main', 3, jpg, '');
  await assert.rejects(s.putImage(GC, 'c1', 'main', 4, jpg, ''), /niveau n’existe pas/);
  await assert.rejects(s.putImage(GC, 'c1', 'main', 0, Buffer.from('MZ executable....'), ''), /JPEG, PNG ou WebP/);
  assert.equal((await s.getImage(GC, 'c1', 'main', 3)).mime, 'image/jpeg');
  const v2 = await s.save(GC, 'c1', 'main', { footprint: FOOT, levels: 2, data: { occupied: [2], spots: [{ lineId: 3, level: 2, lng: -0.5583, lat: 47.4683 }] } }, '');
  assert.deepEqual(v2.data.occupied, [0], 'niveau occupé disparu : retour au rez-de-chaussée');
  assert.equal(v2.data.spots.length, 0, 'poste du niveau retiré enlevé');
  assert.equal(db.images.length, 0, 'plan du niveau retiré supprimé');
  await s.remove(GC, 'c1', 'main', '');
  assert.equal(db.plans.length, 0);
  assert.deepEqual(log, [
    'Locaux (BETA) : plan modifié | Site principal',
    'Locaux (BETA) : plan d’évacuation importé | Site principal, 3e étage',
    'Locaux (BETA) : plan effacé | Site principal',
  ]);
});

test('un client hors périmètre reste introuvable', async () => {
  const { s } = setup();
  await assert.rejects(s.get(GC, 'autre'), /404/);
  await assert.rejects(s.getImage(GC, 'c1', 'main', 0), /Aucun plan/);
});
