// Tests du service d'exploitation contre un faux Wazo : règles métier et cloisonnement.
// Lancer après `npm run build` : node --test test/
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { OpsService } = require('../dist/ops/ops.service.js');
const { createWazo, T } = require('./fake-wazo.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC', partnerId: null };
const PART = { id: 'p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };
function setup() {
  const w = createWazo(); const log = []; let meta = {};
  const ops = new OpsService(
    { client: { update: async ({ data }) => { meta = data.meta; } } }, w.wazo,
    { log: async (e) => log.push(e) },
    { get: async () => ({ id: 'c1', wazoTenantUuid: T, meta, mainNumber: '02 41 87 30 12' }), postes: async () => w.postes() },
  );
  return { ops, w, log };
}

test('chaque écran se lit sans erreur', async () => {
  const { ops } = setup();
  for (const a of ['prov', 'keys', 'pres', 'lines', 'filt', 'sb', 'pick', 'conf', 'park', 'page', 'dir', 'fax', 'codes', 'live', 'cdr', 'rec', 'stats', 'perm', 'block', 'alerts', 'out']) {
    const r = await ops.read(GC, 'c1', a);
    assert.ok(r && typeof r === 'object', a);
  }
});

test('filtrage d’appels : personnes lues au format de wazo-confd ({ users: [...] }) comme en liste', async () => {
  const { ops, w } = setup();
  const r = await ops.read(GC, 'c1', 'filt');
  assert.deepEqual(r.filters[0].boss.map((p) => [p.who, p.ext]), [['Dr Morin', '103']]);
  assert.deepEqual(r.filters[0].secr.map((p) => [p.who, p.ext]), [['Secrétariat', '105']]);
  assert.equal(r.filters[0].strategy, 'Les assistants d’abord, puis la personne filtrée');
  const get = w.wazo.get;
  w.wazo.get = async (p, t) => (p === '/confd/1.1/callfilters'
    ? { items: [{ id: 2, name: 'Ancien format', recipients: [{ uuid: w.users[2].uuid, firstname: 'Dr', lastname: 'Morin' }], surrogates: [] }] }
    : get.call(w.wazo, p, t));
  const old = await ops.read(GC, 'c1', 'filt');
  assert.deepEqual(old.filters[0].boss.map((p) => p.who), ['Dr Morin']);
  assert.deepEqual(old.filters[0].secr, []);
});

test('un partenaire ne voit ni les postes sans client ni le raccordement', async () => {
  const { ops } = setup();
  const p = await ops.read(PART, 'c1', 'prov');
  assert.ok(p.detected.every((d) => d.src === 'client'));
  await assert.rejects(ops.read(PART, 'c1', 'out'), (e) => e.getStatus() === 403);
  await assert.rejects(ops.assign(PART, 'c1', 'c'.repeat(32), 20, ''), (e) => e.getStatus() === 404);
  const g = await ops.read(GC, 'c1', 'prov');
  assert.ok(g.detected.some((d) => d.src === 'reseau'));
});

test('attribuer un poste détecté sur le réseau à une ligne libre', async () => {
  const { ops, log } = setup();
  await ops.assign(GC, 'c1', 'c'.repeat(32), 20, '');
  const p = await ops.read(GC, 'c1', 'prov');
  assert.ok(!p.detected.some((d) => d.id === 'c'.repeat(32)));
  assert.equal(log.at(-1).action, 'Poste attribué');
  await assert.rejects(ops.assign(GC, 'c1', 'f'.repeat(32), 10, ''), /déjà un poste/);
});

test('touches de supervision : jamais vers le poste lui-même', async () => {
  const { ops, w } = setup();
  const me = w.users[0];
  const before = await ops.keysFor(GC, 'c1', me.uuid);
  assert.equal(before.keys.filter((k) => k.self).length, 1);
  const after = await ops.autoBlf(GC, 'c1', me.uuid, '');
  assert.equal(after.keys.filter((k) => k.self).length, 0);
  const sup = after.keys.filter((k) => k.user).map((k) => k.who).sort();
  assert.deepEqual(sup, ['Dr Caillaud', 'Dr Lefèvre', 'Dr Morin', 'Secrétariat']);
  assert.ok(after.keys.some((k) => k.type === 'Renvoi'), 'les autres touches ne bougent pas');
});

test('pas d’enregistrement sans message d’information', async () => {
  const { ops, w } = setup();
  await assert.rejects(ops.setRecRule(GC, 'c1', 'out', true, ''), /message d’information/);
  const r = await ops.setAnnounce(GC, 'c1', 'telora/information-enregistrement.wav', '');
  assert.equal(r.announce, 'information-enregistrement');
  const on = await ops.setRecRule(GC, 'c1', 'out', true, '');
  assert.equal(on.rules.find((x) => x.k === 'out').st, 'on');
  assert.ok(w.users.every((u) => u.call_record_outgoing_external_enabled));
});

test('un enregistrement qui n’appartient pas à l’appel est refusé', async () => {
  const { ops } = setup();
  await assert.rejects(ops.recording(GC, 'c1', 501, '9b9b9b9b-2222-4222-8222-222222222222', ''), (e) => e.getStatus() === 404);
  const f = await ops.recording(GC, 'c1', 501, '9a9a9a9a-1111-4111-8111-111111111111', '');
  assert.ok(f.body.length > 0);
});

test('Ne pas déranger, droits d’appel et alertes', async () => {
  const { ops, w, log } = setup();
  const p = await ops.setDnd(GC, 'c1', w.users[1].uuid, true, '');
  assert.ok(p.cols.find((c) => c.k === 'dnd').users.some((u) => u.who === 'Dr Lefèvre'));
  const r = await ops.setPerm(GC, 'c1', 3, true, '');
  assert.equal(r.rules.find((x) => x.id === 3).on, true);
  const a = await ops.setAlert(GC, 'c1', 'long', true, '');
  assert.ok(a.recent.some((x) => x.l.includes('plus d’une heure')));
  assert.equal(log.length, 3);
});

test('les mots de passe et codes d’accès ne sortent jamais', async () => {
  const { ops } = setup();
  const all = JSON.stringify([await ops.read(GC, 'c1', 'lines'), await ops.read(GC, 'c1', 'conf')]);
  assert.ok(!all.includes('4242'), 'code de conférence');
  assert.ok(!/password|secret/i.test(all));
});
