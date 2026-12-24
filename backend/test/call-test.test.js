// Essais réels : faire sonner un poste, lancer une route d'appel, suivre et raccrocher.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CallTestService, APP_NAME } = require('../dist/ops/call-test.service.js');
const { createCalls } = require('./fake-calls.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC' };
function setup(o) {
  const F = createCalls(o), log = [];
  const s = new CallTestService(F.wazo, { log: async (e) => log.push(e) }, { get: async (_u, id) => ({ id, wazoTenantUuid: id === 'c2' ? 'T2' : 'T1' }) });
  let clock = 1e6; s.now = () => clock; s.wait = async () => {};
  return { s, F, log, tick: (sec) => { clock += sec * 1000; } };
}

test('poste : cette ligne seule sonne, puis musique au décroché, puis raccroché', async () => {
  const { s, F, log } = setup();
  const v = await s.ring(GC, 'c1', 10, '');
  const c = F.sent.find((x) => x.p === '/calld/1.0/calls');
  assert.deepEqual(c.b.source, { user: 'u-101', line_id: 10 });
  assert.deepEqual(c.b.destination, { context: 'wazo-application', extension: 's', priority: 1 });
  assert.equal(c.b.variables.WAZO_APPLICATION_UUID, 'app-1'); assert.equal(c.t, 'T1');
  assert.ok(Object.values(c.b.variables).every((x) => typeof x === 'string' && x.length), 'calld refuse les valeurs vides');
  assert.equal(v.running, true);
  assert.deepEqual((await s.read(GC, 'c1')).ringing, [{ lineId: 10, ext: '101', who: 'Accueil' }]);
  F.answer(10); assert.equal((await s.read(GC, 'c1')).answered.ext, '101');
  F.end(); const e = await s.read(GC, 'c1'); assert.equal(e.running, false); assert.equal(e.answered.ext, '101');
  assert.equal(log[0].ok, true); assert.match(log[0].action, /sonnerie/);
});

test('poste : hors ligne, sans utilisateur, inconnu ou refusé par Wazo', async () => {
  const { s, F, log } = setup();
  await assert.rejects(s.ring(GC, 'c1', 11, ''), /pas enregistré/);
  await assert.rejects(s.ring(GC, 'c1', 12, ''), /pas d’utilisateur/);
  await assert.rejects(s.ring(GC, 'c1', 99, ''), /introuvable/);
  await assert.rejects(s.ring({ ...GC, kind: 'CLIENT' }, 'c1', 10, ''), /techniciens/);
  assert.equal(F.sent.length, 0);
  F.refuse = true; await assert.rejects(s.ring(GC, 'c1', 10, ''), /refusé/); assert.equal(log.at(-1).ok, false);
  F.refuse = false; await s.ring(GC, 'c1', 10, ''); // un échec ne bloque pas l'essai suivant
});

test('route : vrai numéro et vrai contexte entrant, postes suivis, coupé après le décroché', async () => {
  const { s, F, tick } = setup();
  await s.route(GC, 'c1', 'n1', '');
  const c = F.sent.find((x) => /applications\/app-1\/calls$/.test(x.p));
  assert.equal(c.b.exten, '0241873012'); assert.equal(c.b.context, 'ctx-incall'); assert.equal(c.b.variables.WAZO_TENANT_UUID, 'T1');
  F.ringLine(10); F.ringLine(13);
  let v = await s.read(GC, 'c1'); assert.deepEqual(v.ringing.map((x) => x.ext), ['101', '103']); assert.equal(v.auto, false);
  F.answer(13); v = await s.read(GC, 'c1'); assert.equal(v.answered.ext, '103'); assert.equal(v.running, true); assert.equal(v.auto, false);
  tick(5); v = await s.read(GC, 'c1'); assert.equal(v.running, false); assert.equal(F.calls.length, 1, 'l’appel étranger à l’essai est laissé'); assert.deepEqual(v.rang.map((x) => x.ext), ['101', '103']);
});

test('route : SVI décroché, la touche part sur la jambe qui suit la route', async () => {
  const { s, F } = setup();
  await s.route(GC, 'c1', 'n1', '');
  F.up(); assert.equal((await s.read(GC, 'c1')).auto, true);
  await s.keys(GC, 'c1', '#');
  assert.equal(F.sent.at(-1).p, '/calld/1.0/calls/call-1-leg2/dtmf?digits=%23');
  const v = await s.stop(GC, 'c1'); assert.equal(v.running, false); assert.equal(v.stopped, true);
  await assert.rejects(s.keys(GC, 'c1', '1'), /Aucun essai/);
});

test('un seul essai à la fois par client, même lancés ensemble ; l’application est créée une fois', async () => {
  const { s, F } = setup();
  const r = await Promise.allSettled([s.route(GC, 'c1', 'n1', ''), s.ring(GC, 'c1', 10, '')]);
  assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']); assert.match(r.find((x) => x.reason).reason.message, /déjà en cours/);
  await s.stop(GC, 'c1'); await s.ring(GC, 'c1', 10, '');
  const apps = F.sent.filter((x) => x.p === '/confd/1.1/applications'); assert.equal(apps.length, 1);
  assert.deepEqual(apps[0].b, { name: APP_NAME, destination: 'node', destination_options: { type: 'holding', music_on_hold: 'moh-1', answer: true } });
});

test('raccrochage refusé : l’essai reste ouvert, puis la durée maximale le libère', async () => {
  const { s, F, tick } = setup();
  await s.route(GC, 'c1', 'n1', ''); F.stuck = true;
  await assert.rejects(s.stop(GC, 'c1'), /refusé/); assert.equal((await s.read(GC, 'c1')).running, true);
  tick(121); assert.equal((await s.stop(GC, 'c1')).running, false);
});

test('numéro inconnu, Wazo pas prêt, suivi illisible', async () => {
  const { s, F } = setup();
  await assert.rejects(s.route(GC, 'c1', 'n9', ''), /introuvable/);
  F.ready = false; await assert.rejects(s.route(GC, 'c1', 'n1', ''), /pas encore préparé/); F.ready = true;
  await s.route(GC, 'c1', 'n1', ''); F.blind = true; assert.equal((await s.read(GC, 'c1')).running, true, 'une lecture ratée ne termine pas l’essai');
  assert.equal(await s.read(GC, 'c2'), null);
});
