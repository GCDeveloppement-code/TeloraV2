// Rechargement des postes : MAC dans l'adresse demandée, route interne, états.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { reloadView, macOfUri, RELOAD_DELAY_MS } = require('../dist/devices/reload-state.js');
const { ProvHitService } = require('../dist/devices/prov-hit.service.js');
const { ProvHitController } = require('../dist/devices/prov-hit.controller.js');
const { SettingsService } = require('../dist/devices/settings.service.js');
const { createProvd } = require('./fake-provd.js');

const A = 'a'.repeat(32);

test('MAC extraite de l’adresse demandée, selon la marque', () => {
  assert.equal(macOfUri('/CLE123/805ec055080d.cfg'), '80:5e:c0:55:08:0d');
  assert.equal(macOfUri('/CLE123/cfg805ec055080d.xml'), '80:5e:c0:55:08:0d');
  assert.equal(macOfUri('/CLE123/805EC055080D.cfg?x=1'), '80:5e:c0:55:08:0d');
  assert.equal(macOfUri('/CLE123/y000000000000.cfg'), null, 'fichier commun');
  assert.equal(macOfUri('/CLE123/000000000000.cfg'), null);
  assert.equal(macOfUri('/CLE123/contacts.xml'), null);
  assert.equal(macOfUri(''), null);
});

test('états : envoyé, rechargé, pas rechargé, échec', () => {
  const at = new Date('2026-12-17T10:00:00Z'), now = at.getTime();
  assert.equal(reloadView(null), 'aucun');
  assert.equal(reloadView({ state: 'echec', at }), 'echec');
  assert.equal(reloadView({ state: 'envoye', at }, now + 10_000), 'envoye');
  assert.equal(reloadView({ state: 'envoye', at }, now + RELOAD_DELAY_MS + 1), 'pas_recharge');
  assert.equal(reloadView({ state: 'envoye', at, lastFetchAt: new Date(now + 20_000) }, now + RELOAD_DELAY_MS + 1), 'recharge');
  assert.equal(reloadView({ state: 'envoye', at, lastFetchAt: new Date(now - 60_000) }, now + 10_000), 'envoye', 'récupération avant l’envoi : ne compte pas');
  assert.equal(reloadView({ state: 'envoye', at, lastFetchAt: new Date(now - 2_000) }, now + 10_000), 'recharge', 'tolérance de 5 s');
});

test('route interne : secret obligatoire, MAC connue enregistrée, inconnue ignorée', async () => {
  const f = createProvd(); const rows = { [A]: { deviceId: A, state: 'envoye', at: new Date(Date.now() - 1000), lastFetchAt: null } };
  const prisma = { deviceSync: { updateMany: async ({ where, data }) => { if (rows[where.deviceId]) Object.assign(rows[where.deviceId], data); } } };
  const ctl = new ProvHitController(new ProvHitService(prisma, f.wazo));
  const old = process.env.PROV_HIT_SECRET;
  try {
    delete process.env.PROV_HIT_SECRET;
    await assert.rejects(() => ctl.hit('x', '/K/805ec055080d.cfg'), /Not Found/, 'sans secret configuré : fermé');
    process.env.PROV_HIT_SECRET = 'bon-secret';
    await assert.rejects(() => ctl.hit('mauvais', '/K/805ec055080d.cfg'), /Not Found/);
    await assert.rejects(() => ctl.hit(undefined, '/K/805ec055080d.cfg'), /Not Found/);
    assert.equal(rows[A].lastFetchAt, null);
    await ctl.hit('bon-secret', '/K/00155500aaaa.cfg'); // MAC inconnue
    assert.equal(rows[A].lastFetchAt, null);
    await ctl.hit('bon-secret', '/K/805ec055080d.cfg');
    assert.ok(rows[A].lastFetchAt instanceof Date);
    assert.equal(reloadView(rows[A]), 'recharge');
  } finally { if (old === undefined) delete process.env.PROV_HIT_SECRET; else process.env.PROV_HIT_SECRET = old; }
});

test('GET sync : attente du poste, puis rechargé, puis pas rechargé', async () => {
  const row = { deviceId: A, clientId: 'c1', state: 'envoye', at: new Date(), err: null, lastFetchAt: null };
  const prisma = { deviceSync: { findUnique: async () => row } };
  const clients = { get: async () => ({ id: 'c1', wazoTenantUuid: 'T1', meta: null }) };
  const s = new SettingsService(prisma, createProvd().wazo, { log: async () => {} }, clients, {});
  const GC = { id: 'gc', name: 'Q', kind: 'GC' };
  assert.equal((await s.syncState(GC, 'c1', A)).state, 'envoye');
  row.lastFetchAt = new Date(Date.now() + 1000);
  const r = await s.syncState(GC, 'c1', A);
  assert.equal(r.state, 'recharge'); assert.ok(r.fetchedAt);
  row.lastFetchAt = null; row.at = new Date(Date.now() - RELOAD_DELAY_MS - 5000);
  assert.equal((await s.syncState(GC, 'c1', A)).state, 'pas_recharge');
});
