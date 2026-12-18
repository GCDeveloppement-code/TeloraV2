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
  assert.deepEqual([line(f, 11), line(f, 12)].map((l) => [l.device_id, l.position ?? 1]), [[A, 2], [A, 3]]);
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

// ===== Combinés et bases radio =====
const { checkDect, dectCfg } = require('../dist/devices/dect.js');
const { cfgId } = require('../dist/devices/devices.service.js');

test('lignes Yealink : borne monocellule, un combiné par compte', () => {
  const i = phoneInfo('Yealink W70B');
  const d = checkDect(i, { handsets: [{ model: 'W73H' }, { model: 'W56H' }] });
  assert.equal(dectCfg(i, d, { 1: 'Accueil', 2: 'Cariste' }), [
    'handset.1.name = Accueil', 'handset.1.incoming_lines = 1', 'handset.1.dial_out_lines = 1', 'handset.1.dial_out_default_line = 1',
    'handset.2.name = Cariste', 'handset.2.incoming_lines = 2', 'handset.2.dial_out_lines = 2', 'handset.2.dial_out_default_line = 2',
  ].join('\n'));
  assert.throws(() => checkDect(phoneInfo('Yealink W60B'), { handsets: [{ ipui: '0328D3C1A2' }] }), /IPUI n’est pas géré/);
  const w = checkDect(i, { handsets: [{ model: 'W73H', ipui: '0328D3C1A2' }] });
  assert.match(dectCfg(i, w, {}), /handset\.1\.ipui = 0328D3C1A2\nhandset\.1\.reg\.enable = 1/, 'W70B : enregistrement par IPUI');
  assert.throws(() => checkDect(i, { handsets: [], bases: [{ mac: '805ec0aa0001', sync: 1 }] }), /pas un DECT Manager/);
});

test('lignes Yealink : DECT Manager, IPUI et bases autorisées', () => {
  const i = phoneInfo('Yealink W80DM');
  const d = checkDect(i, { handsets: [{ model: 'W73H', ipui: '0328d3c1a2' }, { model: 'W59R' }], bases: [{ mac: '80:5E:C0:AA:00:01', name: 'Bureaux', sync: 1 }, { mac: '80-5e-c0-aa-00-02', name: 'Atelier', sync: 2 }] });
  assert.equal(dectCfg(i, d, { 1: 'Accueil' }), [
    'handset.1.name = Accueil', 'handset.1.ipui = 0328D3C1A2', 'handset.1.reg.enable = 1',
    'station.allowed.1.mac = 805ec0aa0001', 'station.allowed.1.sync.level = 1', 'station.allowed.1.name = Bureaux',
    'station.allowed.2.mac = 805ec0aa0002', 'station.allowed.2.sync.level = 2', 'station.allowed.2.name = Atelier',
  ].join('\n'));
  assert.throws(() => checkDect(i, { handsets: [{ ipui: 'XYZ' }] }), /10 caractères/);
  assert.throws(() => checkDect(i, { handsets: [{ ipui: '0328D3C1A2' }, { ipui: '0328d3c1a2' }] }), /déjà utilisé/);
  assert.throws(() => checkDect(i, { handsets: [], bases: [{ mac: '805ec0aa0001', sync: 1 }, { mac: '80:5e:c0:aa:00:01', sync: 2 }] }), /en double/);
  assert.throws(() => checkDect(i, { handsets: [], bases: [{ mac: '805ec0aa0001', sync: 11 }] }), /entre 1 et 10/);
  const w75 = phoneInfo('Yealink W75DM');
  assert.throws(() => checkDect(w75, { handsets: [], bases: Array.from({ length: 4 }, (_, k) => ({ mac: `805ec0aa000${k}`, sync: 1 })) }), /3 bases au plus/);
  const d75 = checkDect(w75, { handsets: [{ model: 'W59R', ipui: '0328D3C1A2' }], bases: [{ mac: 'c4fc22cf2bff', name: 'Bureau', sync: 1 }, { mac: 'c4fc22cf2c00', name: 'Atelier', sync: 2 }] });
  assert.match(dectCfg(w75, d75, { 1: 'w59r' }), /handset\.1\.ipui = 0328D3C1A2[\s\S]*station\.allowed\.2\.mac = c4fc22cf2c00/, 'W75DM : IPUI et deux bases');
  assert.equal(phoneInfo('Yealink W90DM').bases, 60);
});

test('enregistrer une borne : lignes sur leurs comptes, config écrite, réglages conservés', async () => {
  const { f, log, dev } = setup();
  await dev.saveBorne(GC, 'c1', A, {
    handsets: [{ model: 'W73H', ipui: '0328D3C1A2', lineId: 11 }, { model: 'W59R', lineId: 10 }, { model: 'W56H' }],
    bases: [{ mac: '80:5e:c0:aa:00:01', name: 'Bureaux', sync: 1 }],
  }, '10.0.0.1');
  assert.deepEqual([line(f, 11), line(f, 10)].map((l) => [l.device_id, l.position ?? 1]), [[A, 1], [A, 2]], 'combiné 1 = ligne 121, combiné 2 = ligne 120');
  const raw = f.configs[cfgId(A)].raw_config;
  assert.match(raw.X_telora_extra, /handset\.1\.name = Dr Morin/);
  assert.match(raw.X_telora_extra, /handset\.2\.name = Accueil/);
  assert.match(raw.X_telora_extra, /station\.allowed\.1\.mac = 805ec0aa0001/);
  assert.ok(raw.admin_password, 'la borne a son propre mot de passe');
  assert.equal(log.at(-1).action, 'Borne DECT modifiée');
  const v = await dev.borne(GC, 'c1', A);
  assert.deepEqual(v.handsets.map((h) => [h.n, h.model, h.ext]), [[1, 'W73H', '121'], [2, 'W59R', '120'], [3, 'W56H', '']]);
  assert.equal(v.dm, true); assert.equal(v.radio.length, 1);
  // Retirer un combiné : sa ligne quitte la borne, la config suit.
  await dev.saveBorne(GC, 'c1', A, { handsets: [{ model: 'W73H', ipui: '0328D3C1A2', lineId: 11 }], bases: [] }, '');
  assert.equal(line(f, 10).device_id, null);
  assert.doesNotMatch(f.configs[cfgId(A)].raw_config.X_telora_extra, /station\.allowed/);
  await assert.rejects(dev.saveBorne(GC, 'c1', A, { handsets: [{ lineId: 11 }, { lineId: 11 }] }, ''), /que sur un combiné/);
});

test('préparer une borne avec ses combinés en une fois', async () => {
  const { f, dev } = setup();
  const r = await dev.prepare(GC, 'c1', { mac: '80:5e:c0:00:00:50', sn: '3W80DM01', model: 'yealink-w80dm', handsets: [{ model: 'W73H', lineId: 11 }, { model: 'W73H', lineId: 12 }], bases: [{ mac: '805ec0aa0009', name: 'Quai', sync: 1 }] }, '');
  assert.equal(r.assigned, true);
  assert.deepEqual([line(f, 11), line(f, 12)].map((l) => [l.device_id, l.position ?? 1]), [[r.id, 1], [r.id, 2]]);
  assert.match(f.configs[cfgId(r.id)].raw_config.X_telora_extra, /station\.allowed\.1\.name = Quai/);
  await assert.rejects(dev.prepare(GC, 'c1', { mac: '80:5e:c0:00:00:51', model: 'yealink-w60b', handsets: [{ ipui: '0328D3C1A2' }] }, ''), /IPUI/);
  assert.ok(!f.devices.some((d) => d.mac === '80:5e:c0:00:00:51'), 'rien n’est créé si les combinés sont refusés');
});
