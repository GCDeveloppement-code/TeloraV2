// Suivi des envois de configuration aux postes (DeviceSync), quel que soit l'écran d'où part
// l'envoi. Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SyncTrackerService } = require('../dist/devices/sync-tracker.service.js');
const { WazoService } = require('../dist/wazo/wazo.service.js');

const D = 'b'.repeat(32);
function fakePrisma() {
  const rows = new Map();
  return {
    rows,
    client: { findFirst: async ({ where }) => (where.wazoTenantUuid === 'T1' ? { id: 'c1' } : null) },
    deviceSync: { upsert: async ({ where, create, update }) => { rows.set(where.deviceId, { ...(rows.get(where.deviceId) ?? create), ...update }); } },
  };
}
function wazoWith(fail) {
  const w = new WazoService();
  w.send = async (m, p) => { if (fail) throw new Error('Wazo a refusé la demande (500)'); return undefined; };
  return w;
}
const tick = () => new Promise((r) => setTimeout(r, 10));

test('un synchronize réussi est noté « envoyé » avec l’heure, pour le bon client', async () => {
  const prisma = fakePrisma(), w = wazoWith(false);
  new SyncTrackerService(prisma, w).onModuleInit();
  await w.get(`/confd/1.1/devices/${D}/synchronize`, 'T1'); await tick();
  const r = prisma.rows.get(D);
  assert.equal(r.state, 'envoye'); assert.equal(r.clientId, 'c1'); assert.equal(r.err, null); assert.ok(r.at instanceof Date);
});

test('un synchronize refusé est noté « échec », et l’erreur remonte quand même à l’appelant', async () => {
  const prisma = fakePrisma(), w = wazoWith(true);
  new SyncTrackerService(prisma, w).onModuleInit();
  await assert.rejects(w.get(`/confd/1.1/devices/${D}/synchronize`, 'T1'), /refusé/); await tick();
  assert.equal(prisma.rows.get(D).state, 'echec'); assert.match(prisma.rows.get(D).err, /refusé/);
});

test('rien n’est noté pour une autre requête, un tenant inconnu ou sans tenant', async () => {
  const prisma = fakePrisma(), w = wazoWith(false);
  new SyncTrackerService(prisma, w).onModuleInit();
  await w.get(`/confd/1.1/devices/${D}`, 'T1');
  await w.get(`/confd/1.1/devices/${D}/synchronize`, 'T2');
  await w.get(`/confd/1.1/devices/${D}/synchronize`);
  await tick();
  assert.equal(prisma.rows.size, 0);
});
