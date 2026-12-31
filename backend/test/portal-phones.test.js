// Espace client, page Téléphones : ce que le client voit, ce qui part au poste, cloisonnement.
process.env.TZ = 'Europe/Paris';
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const W = require('../dist/devices/wallpapers.js');
const { PHONE_MODELS } = require('../dist/devices/models.catalog.js');
const { SettingsService } = require('../dist/devices/settings.service.js');
const { ClockService } = require('../dist/devices/clock.service.js');
const { PortalService } = require('../dist/portal/portal.service.js');
const { ALL_PERMS, portalUser, readPerms } = require('../dist/portal/portal.types.js');
const { assertInScope } = require('../dist/common/scope.js');
const { createProvd } = require('./fake-provd.js');
const { fakePortal } = require('./fake-portal.js');

const A = 'a'.repeat(32), M = '1'.repeat(32), D = '2'.repeat(32), G = '3'.repeat(32);
const image = (size = '1024x600') => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=teal:s=${size}`, '-frames:v', '1', '-f', 'mjpeg', 'pipe:1']).toString('base64');
const status = (code) => (e) => { assert.equal(e.getStatus(), code, e.message); return true; };

function setup() {
  const f = createProvd(), logs = [], sync = {};
  f.devices.push({ id: M, mac: '00:15:65:00:00:11', vendor: 'Yealink', model: 'T31P', template_id: 'defaultconfigdevice', tenant: 'T1', status: 'configured' },
    { id: D, mac: '00:15:65:00:00:12', vendor: 'Yealink', model: 'W70B', template_id: 'defaultconfigdevice', tenant: 'T1', status: 'configured' },
    { id: G, mac: '00:0b:82:00:00:13', vendor: 'Grandstream', model: 'GRP2614', template_id: 'defaultconfigdevice', tenant: 'T1', status: 'configured' });
  f.lines.push(...[[M, '122', 'Atelier'], [D, '123', 'Livraison'], [G, '124', 'Dépôt']].map(([id, ext, who], i) => ({ id: 20 + i, tenant: 'T1', device_id: id, extensions: [{ exten: ext }], users: [{ firstname: who, lastname: '' }] })));
  const partner = { id: 'p1', name: 'VIP', color: '#000' };
  const rows = [{ id: 'cA', name: 'Arcades', partnerId: 'p1', partner, wazoTenantUuid: 'T1', meta: null }, { id: 'cB', name: 'Autre', partnerId: 'p1', partner, wazoTenantUuid: 'T2', meta: null }];
  const clients = { get: async (u, id) => { const c = rows.find((x) => x.id === id); assertInScope(u, c ?? null); return c; } };
  const prisma = { deviceSync: { findUnique: async ({ where }) => sync[where.deviceId] ?? null, upsert: async ({ where, update }) => { sync[where.deviceId] = update; } }, client: { update: async ({ where, data }) => Object.assign(rows.find((r) => r.id === where.id), data) } };
  const audit = { log: async (e) => logs.push(e) };
  const sets = new SettingsService(prisma, f.wazo, audit, clients, new ClockService(prisma, f.wazo, audit, clients));
  const { db, cfg } = fakePortal({ clients: rows, published: {} });
  const portal = new PortalService(db, audit, cfg, null, null, null, sets);
  const ctx = (c, perms = {}) => ({ accessId: c.id, client: c, perms: { ...ALL_PERMS, ...perms }, user: portalUser(c), ip: '' });
  const file = (id) => f.configs[`telora-${id}`]?.raw_config?.X_telora_extra ?? '';
  return { f, logs, rows, db, sets, portal, file, common: () => f.configs['telora-cli-T1'].raw_config.X_telora_extra_client, a: ctx(rows[0]), b: ctx(rows[1]), no: ctx(rows[0], { phone: false }) };
}

test('fonds proposés : un fichier par taille d’écran, JPEG simple à la bonne taille', () => {
  const dir = path.join(__dirname, '../../frontend/public/fonds');
  assert.deepEqual(fs.readdirSync(dir).sort(), W.WALLS.flatMap(([k]) => W.WALL_SIZES.map((s) => W.wallFile(k, s))).sort());
  for (const f of fs.readdirSync(dir)) {
    const b = fs.readFileSync(path.join(dir, f)); let p = 2; while (b[p + 1] !== 0xc0) { assert.notEqual(b[p + 1], 0xc2, `${f} : JPEG progressif`); p += 2 + b.readUInt16BE(p + 2); }
    assert.equal(`${b.readUInt16BE(p + 7)}x${b.readUInt16BE(p + 5)}.jpg`, f.split('-').pop());
  }
});

test('taille d’écran par modèle : couleur oui, niveaux de gris et autres marques non', () => {
  const s = (vendor, model) => W.wallSize({ vendor, model });
  assert.equal(s('Yealink', 'T46U'), '480x272'); assert.equal(s('Yealink', 'SIP-T33G'), '320x240'); assert.equal(s('Yealink', 'T46G'), '480x272'); assert.equal(s('Yealink', 'T58'), '1024x600');
  const none = PHONE_MODELS.filter((m) => m.brand === 'Yealink' && m.kind === 'filaire' && !s('Yealink', m.model)).map((m) => m.model).sort();
  assert.deepEqual(none, ['T30P', 'T31G', 'T31P', 'T41S', 'T41U', 'T42S', 'T42U', 'T43U', 'T53', 'T53W']);
  assert.equal(s('Yealink', 'W70B'), null); assert.equal(s('Grandstream', 'GRP2614'), null);
});

test('le client voit ses téléphones et ce qui s’y règle', async () => {
  const x = setup(), v = await x.portal.phones(x.a);
  assert.deepEqual(v.phones.map((p) => [p.who[0].name, p.kind, p.wall]), [['Accueil', 'fixe', 'Default.jpg'], ['Atelier', 'fixe', null], ['Livraison', 'sansfil', null], ['Dépôt', 'autre', null]]);
  assert.ok(!v.rings.some((r) => /Telora|Yealink/.test(r.label)));
  await assert.rejects(async () => x.portal.phones(x.no), status(403));
  assert.equal(readPerms({ open: true }).phone, true, 'ouvert aux accès déjà créés'); assert.equal(readPerms({ open: true, phone: false }).phone, false);
});

test('un téléphone : sonnerie et fond écrits, autres réglages gardés, poste redémarré', async () => {
  const x = setup(), GC = { id: 'gc', name: 'Q', kind: 'GC' };
  await x.sets.saveDevice(GC, 'cA', A, { set: { y_backlight: '30' }, raw: [{ k: 'features.redial_tone', v: '1' }], apply: 'night' }, '');
  const r = await x.portal.choosePhones(x.a, { phone: A, ring: 'Telora-Plume.wav', wall: 'fond-nuit', apply: 'now' });
  assert.equal(r.sent, 1); assert.deepEqual(x.f.syncs, [A]);
  const l = x.file(A).split('\n');
  for (const w of ['wallpaper_upload.url = https://prov.appgcd.fr/fonds/fond-nuit-480x272.jpg', 'phone_setting.backgrounds = fond-nuit-480x272.jpg', 'phone_setting.ring_type = Telora-Plume.wav', 'phone_setting.backlight_time = 30', 'features.redial_tone = 1']) assert.ok(l.includes(w), w);
  assert.deepEqual([r.phones[0].ring, r.phones[0].wall, r.phones[1].ring], ['Telora-Plume.wav', 'fond-nuit', 'Telora-Onde.wav']);
  assert.ok(x.logs.some((e) => e.actorName === 'Arcades (espace client)' && /choisi par le client/.test(e.action)));
  // Un technicien enregistre ensuite la fiche : le fond choisi reste.
  const own = (await x.sets.deviceSettings(GC, 'cA', A)).own; await x.sets.saveDevice(GC, 'cA', A, { ...own, apply: 'night' }, ''); assert.match(x.file(A), /fond-nuit/);
  await x.portal.choosePhones(x.a, { phone: A, wall: 'Default.jpg', apply: 'now' });
  assert.match(x.file(A), /backgrounds = Default\.jpg/); assert.doesNotMatch(x.file(A), /wallpaper_upload/);
});

test('tous : sonnerie au niveau du client, fond aux seuls écrans couleur, la nuit', async () => {
  const x = setup();
  await x.portal.choosePhones(x.a, { phone: M, ring: 'Telora-Ligne.wav', apply: 'now' }); x.f.syncs.length = 0;
  const r = await x.portal.choosePhones(x.a, { ring: 'Telora-Bureau.wav', wall: 'fond-ocean', apply: 'night' });
  assert.match(x.common(), /ring_type = Telora-Bureau\.wav/); assert.doesNotMatch(x.file(M), /ring_type|backgrounds/); assert.match(x.file(A), /fond-ocean-480x272/);
  assert.deepEqual(x.f.syncs, []); assert.deepEqual([...x.rows[0].meta.pendingSync].sort(), [M, A].sort()); assert.equal(x.file(D) + x.file(G), '');
  assert.deepEqual(r.phones.map((p) => p.pending), [true, true, false, false]);
});

test('image du client : réécrite à chaque taille, servie sans session, supprimée si inutilisée', async () => {
  const x = setup(), { id } = await x.portal.addWall(x.a, image());
  assert.match(id, /^perso-[0-9a-f]{32}$/); assert.equal(x.db.T.phoneWallpaper.length, W.WALL_SIZES.length);
  await x.portal.choosePhones(x.a, { phone: A, wall: id, apply: 'now' });
  const url = /wallpaper_upload\.url = (\S+)/.exec(x.file(A))[1]; assert.ok(url.startsWith(`https://prov.appgcd.fr/fonds/perso/${id}`));
  assert.equal((await x.portal.wall(url.split('/').pop())).readUInt16BE(0), 0xffd8);
  await assert.rejects(x.portal.removeWall(x.a, id), /encore affichée/);
  await x.portal.choosePhones(x.a, { phone: A, wall: 'Default.jpg', apply: 'now' });
  assert.deepEqual((await x.portal.removeWall(x.a, id)).own, []); await assert.rejects(x.portal.wall(url.split('/').pop()), status(404));
  for (const bad of ['', Buffer.from('pas une image').toString('base64'), Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(500)]).toString('base64'), image('4000x3000')]) await assert.rejects(x.portal.addWall(x.a, bad), /ne convient pas/);
});

test('cloisonnement : ni le téléphone, ni l’image d’un autre client, ni un fichier inventé', async () => {
  const x = setup(), { id } = await x.portal.addWall(x.a, image());
  await assert.rejects(x.portal.choosePhones(x.b, { phone: A, ring: 'Telora-Onde.wav', apply: 'now' }), status(404));
  await assert.rejects(x.portal.choosePhones(x.b, { phone: 'b'.repeat(32), wall: id, apply: 'now' }), /n’existe plus/);
  await assert.rejects(x.portal.removeWall(x.b, id), status(404));
  await assert.rejects(x.portal.choosePhones(x.a, { phone: A, ring: 'x\nstatic.auto_provision.server.url = http://pirate', apply: 'now' }), /n’existe plus/);
  await assert.rejects(x.portal.choosePhones(x.a, { phone: D, ring: 'Telora-Onde.wav', apply: 'now' }), status(404));
  for (const f of ['fond-nuit-480x272.jpg', '../x', `${id}.jpg`]) await assert.rejects(x.portal.wall(f), status(404));
  await assert.rejects(async () => x.portal.addWall(x.no, image()), status(403));
});
