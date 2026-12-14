// Annuaire : création de partenaires et de clients (tenant Wazo), avec une base
// et un Wazo en mémoire. Lancer après `npm run build`.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DirectoryService, normNumber, slugify } = require('../dist/clients/directory.service.js');

const GC = { id: 'u-gc', name: 'Quentin', kind: 'GC' };
const PART = { id: 'u-p', name: 'Partenaire', kind: 'PARTNER' };

const { fakeDirectory } = require('./fake-directory.js');

function setup(opts) {
  const f = fakeDirectory(opts); const log = [];
  return { ...f, log, dir: new DirectoryService(f.db, f.wazo, { log: async (e) => log.push(e) }) };
}

test('numéros et identifiants', () => {
  assert.equal(normNumber('0241635570'), '02 41 63 55 70');
  assert.equal(normNumber('+33 2 41 63 55 70'), '02 41 63 55 70');
  assert.equal(normNumber(''), null);
  assert.throws(() => normNumber('12345'), /10 chiffres/);
  assert.equal(slugify('Télécom & Réseaux Ouest'), 'telecom-reseaux-ouest');
});

test('seules les équipes GC créent partenaires et clients', async () => {
  const { dir } = setup();
  await assert.rejects(dir.createPartner(PART, { name: 'X', color: '#C8323D' }), (e) => e.getStatus() === 403);
  await assert.rejects(dir.createClient(PART, { name: 'X', city: 'Y', partnerId: 'p' }), (e) => e.getStatus() === 403);
});

test('partenaire : création, doublon, synapseId rejouable', async () => {
  const { dir, partners } = setup();
  const a = await dir.createPartner(GC, { name: 'VIP Telecom', color: '#C8323D', synapseId: 'SYN-P-1' });
  assert.equal(partners[0].slug, 'vip-telecom');
  await assert.rejects(dir.createPartner(GC, { name: 'VIP Telecom', color: '#000000' }), (e) => e.getStatus() === 409);
  const again = await dir.createPartner(GC, { name: 'VIP Telecom bis', color: '#000000', synapseId: 'SYN-P-1' });
  assert.deepEqual(again, { id: a.id, existing: true }, 'Synapse peut rejouer sans créer de doublon');
  assert.equal(partners.length, 1);
});

test('client : tenant Wazo, contextes, fiche, puis rejouable par synapseId', async () => {
  const { dir, clients, calls, log, ctxs: made, outcalls } = setup();
  const p = await dir.createPartner(GC, { name: 'HighCom', color: '#5B45C9' });
  const c = await dir.createClient(GC, { name: 'EHPAD Les Tilleuls', city: 'Beaupréau', partnerId: p.id, mainNumber: '0241635570', synapseId: 'SYN-C-9' });
  const row = clients[0];
  assert.equal(row.wazoTenantUuid, 'tenant-1');
  assert.equal(row.wazoContext, 'ctx-internal-tenant-1');
  assert.equal(row.mainNumber, '02 41 63 55 70');
  const ctxs = calls.filter((x) => x[0] === 'POST' && x[1] === '/confd/1.1/contexts');
  assert.deepEqual(ctxs.map((x) => [x[2], x[3].type]), [['tenant-1', 'internal'], ['tenant-1', 'incall'], ['tenant-1', 'outcall']]);
  // Le contexte sortant est inclus dans l'interne, et une sortie sûre est prête (sans trunk).
  const internal = made.find((x) => x.type === 'internal'), out = made.find((x) => x.type === 'outcall');
  assert.deepEqual(internal.contexts, [{ id: out.id }]);
  assert.equal(outcalls.length, 1);
  const pats = outcalls[0].extensions.map((e) => e.exten);
  for (const e of ['112', '15', '_0[1-7]XXXXXXXX', '_09XXXXXXXX', '_080XXXXXXX', '_0032.']) assert.ok(pats.includes(e), e);
  assert.ok(!pats.some((e) => e.startsWith('_08[') || e === '_00.' || e.startsWith('_3')), 'pas de surtaxés ni d’international hors Europe');
  assert.ok(outcalls[0].extensions.every((e) => e.caller_id === '0241635570'), 'numéro principal présenté');
  assert.match(calls[0][3].slug, /^t[0-9a-f]{9}$/, 'slug Wazo de 10 caractères');
  assert.ok(log.some((e) => e.action === 'Client créé' && e.clientId === c.id));
  assert.deepEqual(await dir.createClient(GC, { name: 'Autre nom', city: 'X', partnerId: p.id, synapseId: 'SYN-C-9' }), { id: c.id, existing: true });
  await assert.rejects(dir.createClient(GC, { name: 'EHPAD Les Tilleuls', city: 'Beaupréau', partnerId: p.id }), (e) => e.getStatus() === 409);
  assert.equal(calls.filter((x) => x[1] === '/auth/0.1/tenants').length, 1, 'aucun tenant de plus');
});

test('client : si Wazo échoue en route, le tenant créé est supprimé', async () => {
  const { dir, clients, tenants, log } = setup({ failContext: true });
  const p = await dir.createPartner(GC, { name: 'INHERENT', color: '#0E7F73' });
  await assert.rejects(dir.createClient(GC, { name: 'Garage', city: 'Chemillé', partnerId: p.id }), (e) => e.getStatus() === 502);
  assert.equal(clients.length, 0);
  assert.equal(tenants.size, 0, 'pas de tenant orphelin');
  assert.ok(log.some((e) => e.ok === false));
});

test('client : modification tracée, numéro vérifié, synapseId unique', async () => {
  const { dir, clients, log } = setup();
  const p = await dir.createPartner(GC, { name: 'ITAdept', color: '#A86300' });
  const a = await dir.createClient(GC, { name: 'A', city: 'Cholet', partnerId: p.id, synapseId: 'S1' });
  const b = await dir.createClient(GC, { name: 'B', city: 'Cholet', partnerId: p.id });
  await dir.updateClient(GC, a.id, { city: 'Angers', mainNumber: '02 41 00 00 00' });
  assert.equal(clients[0].city, 'Angers');
  const e = log.find((x) => x.action === 'Fiche client modifiée');
  assert.deepEqual([e.before.city, e.after.city], ['Cholet', 'Angers']);
  await assert.rejects(dir.updateClient(GC, a.id, { mainNumber: '123' }), (x) => x.getStatus() === 400);
  await assert.rejects(dir.updateClient(GC, b.id, { synapseId: 'S1' }), (x) => x.getStatus() === 409);
  await assert.rejects(dir.updateClient(PART, a.id, { city: 'X' }), (x) => x.getStatus() === 403);
});
