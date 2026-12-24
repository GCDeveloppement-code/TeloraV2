// Vue du parc : cause de chaque panne, date de début, périmètre du partenaire, actions groupées.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../dist/parc/parc.rules.js');
const { ParcService } = require('../dist/parc/parc.service.js');
const { createParc } = require('./fake-parc.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC' }, PART = { id: 'u2', name: 'Paul', kind: 'PARTNER', partnerId: 'p1' };
const setup = (o) => { const f = createParc(o); return { f, s: new ParcService(f.prisma, f.wazo, f.audit) }; };
const A = 'a'.repeat(32), BORNE = 'b0'.repeat(16);
const cause = (v) => Object.fromEntries(v.rows.map((r) => [r.id, r.cause]));

test('chaque poste reçoit sa cause', async () => {
  const { f, s } = setup(); const v = await s.view(GC);
  assert.deepEqual(cause(v), { [A]: 'off', [f.id(2)]: 'fw', [BORNE]: 'borne', [f.id(20)]: 'site', [f.id(21)]: 'site', [f.id(22)]: 'site', [f.id(23)]: 'site', [f.id(30)]: 'ref', [f.id(31)]: 'fw', [f.id(32)]: 'neuf', [f.id(33)]: 'conf' });
  assert.equal(v.total, 12); assert.equal(v.down, 8, 'ni le poste neuf ni le logiciel ancien ne comptent comme une panne'); assert.equal(v.global, false);
  const b = v.rows.find((r) => r.id === BORNE); assert.deepEqual([b.down, b.ext, b.offline], [['121'], ['120', '121'], false]);
  assert.equal(new Set(v.rows.filter((r) => r.cause === 'site').map((r) => r.place)).size, 1);
});

test('deux sites d’un client : seul le site coupé est regroupé', () => {
  const d = (id, ip, state) => ({ id, clientId: 'c', ip, configured: true, fresh: false, lines: [{ ext: '1', who: '', name: 'x', state }] });
  const up = 'Not in use', off = 'Unavailable';
  assert.deepEqual([...R.deadPlaces([d('1', 'A', off), d('2', 'A', off), d('3', 'B', up), d('4', 'B', off)]).keys()], ['1', '2']);
  assert.equal(R.deadPlaces([d('1', 'A', off)]).size, 0, 'un poste seul n’est pas un site');
});

test('logiciel ancien : même matériel, version installée plus récente, Yealink seulement', () => {
  const p = { a: { version: '66.86.0.160' }, b: { version: '96.86.0.200' }, 'x-ddphone': { version: '66.99.0.1' } };
  assert.equal(R.newerFirmware({ model: 'Yealink T46S', version: '66.86.0.15' }, p), '66.86.0.160');
  assert.equal(R.newerFirmware({ model: 'Yealink T46S', version: '66.86.0.160' }, p), null);
  assert.equal(R.newerFirmware({ model: 'Yealink T48S', version: '65.86.0.15' }, p), null);
  assert.equal(R.newerFirmware({ model: 'Fanvil X4U', version: '66.1.0.1' }, p), null);
  assert.equal(R.newerFirmware({ model: 'Yealink T46S', version: '66.86.0.15' }, null), null);
});

test('un partenaire ne voit que ses clients et ne peut rien lancer', async () => {
  const { f, s } = setup({ gone: new Set(['T3']) }); const v = await s.view(PART);
  assert.deepEqual([...new Set(v.rows.map((r) => r.client.partner))], ['VIP Telecom']);
  assert.deepEqual([v.clients, v.unread], [2, []], 'le client illisible d’un autre partenaire reste caché');
  await assert.rejects(s.act(PART, 'send', [A], ''), (e) => e.getStatus() === 403); assert.equal(f.calls.length, 0);
});

test('un client illisible est signalé et garde ses dates de panne', async () => {
  const { f, s } = setup(); await s.photo(); f.gone.add('T2');
  const v = await s.photo().then(() => s.view(GC));
  assert.deepEqual(v.unread, [{ id: 'c2', name: 'Garage du Lac' }]); assert.ok(f.downs.has(f.id(20)));
});

test('Asterisk muet : personne n’est déclaré en panne et rien ne part', async () => {
  const { f, s } = setup(); f.states.clear(); const v = await s.view(GC);
  assert.deepEqual([v.sip, v.rows.length, f.downs.size], [false, 0, 0]);
  await assert.rejects(s.act(GC, 'send', [A], ''), (e) => e.getStatus() === 503); assert.equal(f.calls.length, 0);
});

test('presque tout le parc muet : la panne est signalée comme générale', async () => {
  const { f, s } = setup(); for (const k of f.states.keys()) f.states.set(k, 'Unavailable');
  assert.equal((await s.view(GC)).global, true);
});

test('début de panne : inconnu au démarrage, exact ensuite, effacé au retour', async () => {
  const { f, s } = setup(); await s.photo();
  assert.equal(f.downs.get(A).exact, false);
  f.states.set('sip2', 'Unavailable'); await s.photo();
  assert.equal(f.downs.get(f.id(2)).exact, true);
  const t = f.downs.get(f.id(2)).since; await s.photo(); assert.equal(f.downs.get(f.id(2)).since, t, 'la date ne bouge plus');
  f.states.set('sip1', 'Not in use'); await s.photo(); assert.ok(!f.downs.has(A));
});

test('la photo est partagée entre deux lectures simultanées', async () => {
  const { f, s } = setup(); let n = 0; const o = f.wazo.endpointStates; f.wazo.endpointStates = () => { n++; return o(); };
  await Promise.all([s.view(GC), s.view(PART)]); await s.view(GC); assert.equal(n, 1);
});

test('renvoyer : en communication épargné, hors ligne pas appelé, bon client, une trace par client', async () => {
  const { f, s } = setup(); const r = await s.act(GC, 'send', [A, f.id(2), f.id(30), f.id(30), 'f'.repeat(32)], '1.2.3.4');
  assert.deepEqual(r, { done: 1, later: 1, busy: 1, offline: 0, skipped: 1, failed: 0, notRun: 0 });
  assert.deepEqual(f.calls.filter((c) => c[0] === 'sync'), [['sync', f.id(30), 'T3']]);
  assert.deepEqual(f.calls.filter((c) => c[0] === 'reconf').map((c) => c[1]).sort(), [A, f.id(30)].sort());
  assert.deepEqual(f.logs.map((l) => [l.clientId, l.ok, l.ip]), [[f.clients[0].id, true, '1.2.3.4'], ['c3', true, '1.2.3.4']]);
});

test('redémarrer : par un compte enregistré, jamais un poste hors ligne', async () => {
  const { f, s } = setup(); const r = await s.act(GC, 'reboot', [A, BORNE, f.id(31)], '');
  assert.deepEqual([r.done, r.offline], [2, 1]);
  assert.deepEqual(f.calls.map((c) => c.join(' ')).sort(), ['notify sip10 Event=check-sync;reboot=true', 'notify sip3 Event=check-sync;reboot=true']);
});

test('arrêt après cinq échecs de suite', async () => {
  const { f, s } = setup(); const ids = [];
  for (let i = 0; i < 30; i++) { const d = f.id(500 + i); ids.push(d); f.fail.add(d); f.tenants.T4.devices.push({ id: d, status: 'configured', vendor: 'Yealink', ip: '9.9.9.9' }); f.tenants.T4.lines.push({ device_id: d, endpoint_sip: { name: 'z' + i }, extensions: [{ exten: '5' + i }] }); f.states.set('z' + i, 'Not in use'); }
  const r = await s.act(GC, 'send', ids, '');
  assert.ok(r.failed >= 5 && r.failed <= 8, `${r.failed} échecs`); assert.equal(r.failed + r.notRun, 30); assert.equal(f.logs[0].ok, false);
});

test('cette nuit : ajouté à la file du client sans perdre le reste', async () => {
  const { f, s } = setup(); f.clients[0].meta = { sites: ['x'], pendingSync: ['deja'] }; f.clients[2].meta = { pendingSync: ['*'] };
  const r = await s.act(GC, 'update', [A, f.id(2), f.id(31)], '');
  assert.deepEqual([r.done, r.skipped], [3, 0], 'le poste 101 hors ligne est lui aussi en retard');
  assert.deepEqual(f.clients[0].meta, { sites: ['x'], pendingSync: ['deja', A, f.id(2)] });
  assert.deepEqual(f.clients[2].meta.pendingSync, ['*']); assert.equal(f.calls.length, 0, 'rien ne part tout de suite');
  assert.equal((await s.act(GC, 'update', [f.id(40)], '')).skipped, 1);
  assert.equal((await s.view(GC)).rows.find((x) => x.id === A).night, true);
});

test('limites et tâche de nuit arrêtée', async () => {
  const { f, s } = setup();
  await assert.rejects(s.act(GC, 'send', Array.from({ length: 101 }, (_, i) => f.id(1000 + i)), ''), /100 postes/);
  process.env.TELORA_CLOCK_NIGHTLY = '0';
  try { await assert.rejects(s.act(GC, 'night', [A], ''), /tâche de nuit/); assert.equal((await s.view(GC)).night, null); } finally { delete process.env.TELORA_CLOCK_NIGHTLY; }
});
