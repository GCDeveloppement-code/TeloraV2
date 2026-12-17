// Bornes DECT : un équipement, plusieurs lignes (une par compte SIP), bases radio et combinés
// jamais provisionnés. Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { phoneInfo } = require('../dist/devices/models.catalog.js');
const { freeSlot, planSlot, applySlot, capacity } = require('../dist/devices/line-slots.js');
const { OpsService } = require('../dist/ops/ops.service.js');
const { DevicesService } = require('../dist/devices/devices.service.js');
const { RpsService } = require('../dist/rps/rps.service.js');
const { createProvd } = require('./fake-provd.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC', partnerId: null };
const A = 'a'.repeat(32);

test('catalogue : bornes, bases radio et combinés reconnus', () => {
  const r = (s) => { const i = phoneInfo(s); return [i.role, i.lines, i.dect]; };
  assert.deepEqual(r('Yealink W70B'), ['borne', 10, true]);
  assert.deepEqual(r('Yealink W75DM'), ['borne', 20, true]);
  assert.deepEqual(r('Yealink W80DM'), ['borne', 100, true]);
  assert.deepEqual(r('Yealink W90DM'), ['borne', 250, true]);
  assert.deepEqual(r('Yealink W75B'), ['base', 0, true], 'W75B ne doit pas être pris pour un W75DM');
  assert.deepEqual(r('Yealink W80B'), ['base', 0, true]);
  assert.deepEqual(r('Yealink W73H'), ['combine', 0, true]);
  assert.deepEqual(r('Yealink T54W'), ['poste', 1, false]);
  assert.deepEqual(r('W80DM'), ['borne', 100, true], 'modèle seul, sans marque (import Synapse)');
  assert.deepEqual(r('Inconnu X1'), ['poste', 1, false]);
});

test('position libre : première place disponible, maximum respecté', () => {
  const dm = { vendor: 'Yealink', model: 'W75DM' };
  assert.equal(freeSlot(dm, []), 1);
  assert.equal(freeSlot(dm, [1, 2, 4]), 3, 'un trou laissé par une ligne retirée est repris');
  assert.throws(() => freeSlot(dm, Array.from({ length: 20 }, (_, i) => i + 1)), /déjà 20 lignes/);
  assert.throws(() => freeSlot({ vendor: 'Yealink', model: 'T46S' }, [1]), /déjà une ligne/);
  assert.throws(() => freeSlot({ description: 'Yealink W80B' }, []), /base radio/);
  assert.throws(() => freeSlot({ model: 'W56H' }, []), /combiné/);
  assert.equal(capacity({ description: 'Yealink W90 DM' }), 250, 'modèle choisi à la préparation, avant le premier contact');
});

test('position relue sur la ligne quand la liste ne la donne pas', async () => {
  const got = [];
  const w = { get: async (p) => { got.push(p); return p === '/confd/1.1/lines/7' ? { position: 2 } : { items: [] }; }, put: async () => {} };
  const pos = await planSlot(w, 'T', { id: 'D', model: 'W70B' }, 9, [{ id: 7, device_id: 'D' }, { id: 8, device_id: 'D', position: 1 }, { id: 9, device_id: null }]);
  assert.equal(pos, 3);
  assert.deepEqual(got, ['/confd/1.1/lines/7']);
  const puts = [];
  await applySlot({ put: async (p, b) => puts.push([p, b]) }, 'T', { id: 9, position: 1 }, 'D', 3);
  assert.deepEqual(puts, [['/confd/1.1/lines/9', { position: 3 }], ['/confd/1.1/lines/9/devices/D', undefined]], 'position posée avant l’association');
});

function setup() {
  const f = createProvd(); const log = [];
  f.devices[0].model = 'W80DM';
  f.lines.push({ id: 12, tenant: 'T1', device_id: null, extensions: [{ exten: '122' }], users: [{ firstname: 'Cariste', lastname: '' }] },
    { id: 13, tenant: 'T1', device_id: null, extensions: [{ exten: '123' }], users: [{ firstname: 'Atelier', lastname: '' }] });
  const audit = { log: async (e) => log.push(e) };
  const clients = { get: async () => ({ id: 'c1', wazoTenantUuid: 'T1', meta: {}, mainNumber: null }), postes: async () => [] };
  const ops = new OpsService({}, f.wazo, audit, clients);
  const dev = new DevicesService(f.wazo, audit, { confirmCode: async () => {} }, clients);
  return { f, log, ops, dev };
}
const line = (f, id) => f.lines.find((l) => l.id === id);

test('une borne prend plusieurs lignes, chacune sur son compte', async () => {
  const { f, log, ops } = setup();
  await ops.assign(GC, 'c1', A, 11, '');
  await ops.assign(GC, 'c1', A, 12, '');
  assert.deepEqual([line(f, 11), line(f, 12)].map((l) => [l.device_id, l.position]), [[A, 2], [A, 3]]);
  assert.match(log.at(-1).target, /compte 3 de la borne/);
  assert.ok(f.syncs.includes(A), 'la borne relit sa configuration');
});

test('retirer une ligne d’une borne : les autres restent, la place se réutilise', async () => {
  const { f, log, ops, dev } = setup();
  await ops.assign(GC, 'c1', A, 11, '');
  await ops.assign(GC, 'c1', A, 12, '');
  const r = await dev.dissociate(GC, 'c1', A, '', 11);
  assert.deepEqual(r, { ok: true, lines: 1, rest: 2 });
  assert.equal(line(f, 11).device_id, null);
  assert.equal(line(f, 10).device_id, A, 'la ligne 120 reste sur la borne');
  assert.equal(log.at(-1).action, 'Ligne retirée de la borne');
  await ops.assign(GC, 'c1', A, 13, '');
  assert.equal(line(f, 13).position, 2, 'le compte 2 libéré est repris');
  await assert.rejects(dev.dissociate(GC, 'c1', A, '', 11), /pas sur ce poste/);
});

test('poste simple, base radio et combiné : refus clairs', async () => {
  const { f, ops, dev } = setup();
  f.devices[0].model = 'T46S';
  await assert.rejects(ops.assign(GC, 'c1', A, 11, ''), /déjà une ligne/);
  f.devices[0].model = 'W80B';
  await assert.rejects(ops.assign(GC, 'c1', A, 11, ''), /base radio/);
  await assert.rejects(dev.prepare(GC, 'c1', { mac: '80:5e:c0:00:00:21', model: 'yealink-w80b' }, ''), /base radio/);
  await assert.rejects(dev.prepare(GC, 'c1', { mac: '80:5e:c0:00:00:22', model: 'yealink-w73h' }, ''), /combiné/);
  assert.ok(!f.devices.some((d) => d.mac === '80:5e:c0:00:00:21'), 'rien n’est créé dans Wazo');
});

test('borne préparée avec sa ligne : position 1 posée', async () => {
  const { f, dev } = setup();
  line(f, 11).position = 4; // ligne venue d'une ancienne borne
  const r = await dev.prepare(GC, 'c1', { mac: '80:5e:c0:00:00:30', model: 'yealink-w75dm', lineId: 11 }, '');
  assert.equal(line(f, 11).device_id, r.id);
  assert.equal(line(f, 11).position, 1);
});

test('RPS : le DM y va, jamais une base radio', async () => {
  const saved = [];
  const mk = (model) => new RpsService(
    { client: { findUnique: async () => ({ id: 'c1', wazoTenantUuid: 'T', name: 'Client' }) }, rpsDevice: { upsert: async (q) => saved.push(q.where.mac) } },
    { get: async () => ({ id: A, mac: '80:5e:c0:00:00:40', vendor: 'Yealink', model }) }, { log: async () => {} }, {});
  await mk('W80B').syncDevice('c1', A);
  assert.deepEqual(saved, [], 'base radio : aucun enregistrement RPS');
  await mk('W80DM').syncDevice('c1', A);
  assert.deepEqual(saved, ['805EC0000040'], 'le DM passe par le RPS (ici en erreur : RPS non configuré en test)');
});
