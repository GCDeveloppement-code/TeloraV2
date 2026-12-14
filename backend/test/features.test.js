// Fonctions de service (interception, conférences, parking, interphone,
// filtrage, standard, droits d'appel) contre un faux Wazo qui enregistre les appels.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { FeaturesService } = require('../dist/ops/features.service.js');
const { checkFeature } = require('../dist/ops/features.rules.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC', partnerId: null };
const PART = { id: 'p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };
const U1 = '00000001-aaaa-4aaa-8aaa-000000000001', U2 = '00000002-aaaa-4aaa-8aaa-000000000002', U3 = '00000003-aaaa-4aaa-8aaa-000000000003';

function setup({ failOn, draft } = {}) {
  const calls = []; const store = new Map(); let next = 50;
  const ctx = { id: 9, name: 'arcades-internal', user_ranges: [{ start: '100', end: '199' }], conference_room_ranges: [] };
  const exts = [];
  store.set('/confd/1.1/conferences/7', { id: 7, name: 'Réunion', pin: '1234', admin_pin: null, extensions: [{ id: 300, exten: '801', context: 'arcades-internal' }], incalls: [] });
  store.set('/confd/1.1/callpermissions/3', { id: 3, name: 'International direction', mode: 'allow', extensions: ['_00.'], enabled: true, users: [{ uuid: U1 }], groups: [], outcalls: [] });
  const wazo = {
    async call(method, path, opts = {}) {
      const p = path.split('?')[0]; calls.push([method, path, opts.body]);
      if (failOn && failOn(method, p)) throw new Error('Wazo a refusé');
      if (method === 'GET') {
        if (p === '/confd/1.1/contexts') return path.includes('type=incall') ? { items: [{ name: 'from-extern' }] } : { items: [ctx] };
        if (p === '/confd/1.1/incalls') return { items: [{ id: 1, extensions: [{ exten: '0241873012' }] }] };
        if (p === '/confd/1.1/extensions') { const q = new URLSearchParams(path.split('?')[1]); return { items: exts.filter((e) => e.exten === q.get('exten')) }; }
        if (p === '/confd/1.1/users') return { items: [U1, U2, U3].map((uuid, i) => ({ uuid, firstname: `P${i + 1}`, lastname: '', lines: [{ extensions: [{ exten: String(101 + i) }] }] })) };
        if (p === '/confd/1.1/groups') return { items: [{ id: 1, uuid: 'grp-uuid-1', label: 'Accueil' }] };
        if (p.endsWith('/outcalls') || p.endsWith('/moh')) return { items: [] };
        return store.get(p) ?? null;
      }
      if (method === 'POST') {
        if (p === '/confd/1.1/extensions') { const e = { id: next++, ...opts.body }; exts.push(e); return e; }
        const id = next++; const o = { id, uuid: `${'0'.repeat(8)}-0000-4000-8000-${String(id).padStart(12, '0')}`, ...opts.body }; store.set(`${p}/${id}`, o); return o;
      }
      if (method === 'PUT') { if (p.startsWith('/confd/1.1/contexts/')) Object.assign(ctx, opts.body); return {}; }
      if (method === 'DELETE') { store.delete(p); return {}; }
    },
  };
  wazo.get = (p, t) => wazo.call('GET', p, { tenant: t }); wazo.post = (p, b, t) => wazo.call('POST', p, { tenant: t, body: b });
  wazo.put = (p, b, t) => wazo.call('PUT', p, { tenant: t, body: b }); wazo.del = (p, t) => wazo.call('DELETE', p, { tenant: t });
  const log = [];
  const db = { d: draft ? { data: draft } : null };
  const prisma = { configDraft: { findUnique: async () => db.d, update: async ({ data }) => { db.d = { data: data.data }; } } };
  const svc = new FeaturesService(wazo, { log: async (e) => log.push(e) }, { get: async () => ({ id: 'c1', wazoTenantUuid: 'T', wazoContext: 'arcades-internal' }) }, prisma);
  return { svc, calls, log, ctx, store, db };
}
const has = (calls, m, p) => calls.some(([a, b]) => a === m && b.startsWith(p));

test('interception : création avec qui intercepte et qui est interceptable', async () => {
  const { svc, calls, log } = setup();
  const r = await svc.create(GC, 'c1', 'pick', { name: 'Secrétariat', users: [U1], targets: [U2, U3], targetGroups: [1] }, '');
  assert.ok(r.ok);
  const put = calls.filter(([m, p]) => m === 'PUT' && p.includes('/callpickups/'));
  assert.deepEqual(put.find(([, p]) => p.endsWith('/interceptors/users'))[2], { users: [{ uuid: U1 }] });
  assert.deepEqual(put.find(([, p]) => p.endsWith('/targets/groups'))[2], { groups: [{ id: 1 }] });
  assert.equal(log[0].action, 'Groupe d’interception créé');
});

test('interception : refusée sans personne interceptable', () => {
  assert.throws(() => checkFeature('pick', { name: 'X', users: [U1] }), /interceptable/);
});

test('conférence : numéro dans une plage ouverte à la volée et rattaché', async () => {
  const { svc, calls, ctx } = setup();
  await svc.create(GC, 'c1', 'conf', { name: 'Point équipe', ext: '805', pin: '4321' }, '');
  assert.deepEqual(ctx.conference_room_ranges, [{ start: '800', end: '899' }]);
  assert.ok(calls.some(([m, p]) => m === 'PUT' && /\/conferences\/\d+\/extensions\/\d+$/.test(p)));
  const body = calls.find(([m, p]) => m === 'POST' && p === '/confd/1.1/conferences')[2];
  assert.equal(body.pin, '4321');
});

test('conférence : un code masqué renvoyé tel quel ne change pas le code', async () => {
  const { svc, calls } = setup();
  const f = await svc.get(GC, 'c1', 'conf', '7');
  assert.equal(f.pin, '••••');
  await svc.update(GC, 'c1', 'conf', '7', { ...f, name: 'Réunion du lundi' }, '');
  const put = calls.find(([m, p]) => m === 'PUT' && p === '/confd/1.1/conferences/7')[2];
  assert.equal(put.pin, '1234');
  assert.equal(put.name, 'Réunion du lundi');
});

test('conférence : un numéro entrant qui y mène empêche la suppression', async () => {
  const { svc, store } = setup();
  store.get('/confd/1.1/conferences/7').incalls = [{ id: 1 }];
  await assert.rejects(svc.delete(GC, 'c1', 'conf', '7', ''), /numéro entrant/);
});

test('conférence : suppression retire aussi son numéro interne', async () => {
  const { svc, calls } = setup();
  await svc.delete(GC, 'c1', 'conf', '7', '');
  assert.ok(has(calls, 'DELETE', '/confd/1.1/conferences/7/extensions/300'));
  assert.ok(has(calls, 'DELETE', '/confd/1.1/extensions/300'));
  assert.ok(has(calls, 'DELETE', '/confd/1.1/conferences/7'));
});

test('parking : places cohérentes exigées', () => {
  assert.throws(() => checkFeature('park', { name: 'P', ext: '700', slotsStart: '710', slotsEnd: '701' }), /suivre/);
  assert.throws(() => checkFeature('park', { name: 'P', ext: '705', slotsStart: '701', slotsEnd: '710' }), /une de ses places/);
  assert.ok(checkFeature('park', { name: 'P', ext: '700', slotsStart: '701', slotsEnd: '710' }));
});

test('filtrage : stratégie au format Wazo, personne filtrée et assistants', async () => {
  const { svc, calls } = setup();
  await svc.create(GC, 'c1', 'filt', { name: 'Dr Morin', strategy: 'all-surrogates-then-all-recipients', targets: [U3], users: [U1] }, '');
  assert.equal(calls.find(([m, p]) => m === 'POST' && p === '/confd/1.1/callfilters')[2].strategy, 'all-surrogates-then-all-recipients');
  assert.deepEqual(calls.find(([, p]) => p.endsWith('/recipients/users'))[2], { users: [{ uuid: U3, timeout: null }] });
  assert.throws(() => checkFeature('filt', { name: 'X', strategy: 'all', targets: [U1], users: [U1] }), /propre assistant/);
});

test('droits d’appel : un partenaire ne peut pas ouvrir ni modifier un droit qui autorise', async () => {
  const { svc } = setup();
  await assert.rejects(svc.create(PART, 'c1', 'perm', { name: 'Intl', mode: 'allow', patterns: ['_00.'], users: [U1] }, ''), /équipes GC/);
  await assert.rejects(svc.update(PART, 'c1', 'perm', '3', { name: 'Intl', mode: 'deny', patterns: ['_00.'], users: [U1] }, ''), /équipes GC/);
  const r = await svc.create(PART, 'c1', 'perm', { name: 'Bloquer l’international', mode: 'deny', patterns: ['_00.'], users: [U2] }, '');
  assert.ok(r.ok);
});

test('droits d’appel : seules les différences de rattachement sont envoyées', async () => {
  const { svc, calls } = setup();
  await svc.update(GC, 'c1', 'perm', '3', { name: 'International direction', mode: 'allow', patterns: ['_00.'], users: [U2], groups: [1], pin: '••••' }, '');
  assert.ok(has(calls, 'PUT', `/confd/1.1/users/${U2}/callpermissions/3`));
  assert.ok(has(calls, 'DELETE', `/confd/1.1/users/${U1}/callpermissions/3`));
  assert.ok(has(calls, 'PUT', '/confd/1.1/groups/grp-uuid-1/callpermissions/3'));
  assert.throws(() => checkFeature('perm', { name: 'X', mode: 'deny', patterns: ['00 33; rm'], users: [U1] }), /Motif invalide/);
});

test('création interrompue : la fiche créée est retirée, l’échec est tracé', async () => {
  const { svc, calls, log } = setup({ failOn: (m, p) => m === 'PUT' && p.endsWith('/members/users') });
  await assert.rejects(svc.create(GC, 'c1', 'sb', { name: 'Standard', users: [U1] }, ''), /refusé/);
  assert.ok(calls.some(([m, p]) => m === 'DELETE' && p.startsWith('/confd/1.1/switchboards/')));
  assert.equal(log.at(-1).ok, false);
});

test('fax : création dans le contexte entrant, ajoutée au brouillon ouvert', async () => {
  const { svc, calls, db } = setup({ draft: { nums: [{ id: 'n1', num: '02 41 87 30 12', type: 'Principal', d: { t: 'plan' } }] } });
  const r = await svc.faxSave(GC, 'c1', null, { num: '02 41 87 30 99', email: 'fax@cabinet.fr' }, '');
  const inc = calls.find(([m, p]) => m === 'POST' && p === '/confd/1.1/incalls')[2];
  assert.deepEqual(inc.destination, { type: 'application', application: 'fax_to_mail', email: 'fax@cabinet.fr' });
  assert.deepEqual(calls.find(([m, p]) => m === 'POST' && p === '/confd/1.1/extensions')[2], { exten: '0241873099', context: 'from-extern' });
  assert.equal(db.d.data.nums.at(-1).id, `n${r.id}`);
  assert.equal(db.d.data.nums.at(-1).d.t, 'raw');
});

test('fax : numéro déjà utilisé ou e-mail invalide refusés', async () => {
  const { svc } = setup();
  await assert.rejects(svc.faxSave(GC, 'c1', null, { num: '0241873012', email: 'a@b.fr' }, ''), /déjà un numéro entrant/);
  await assert.rejects(svc.faxSave(GC, 'c1', null, { num: '0241873099', email: 'pas-un-mail' }, ''), /e-mail invalide/);
});
