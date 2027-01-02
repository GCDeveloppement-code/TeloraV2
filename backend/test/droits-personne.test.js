// Fiche d'une personne : droits d'appel vus depuis elle (ordre des règles de Wazo,
// ajout et retrait) et messagerie personnelle publiée avec ses réglages.
// Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decide, canCall } = require('../dist/ops/rights-rules.js');
const { ForwardsService } = require('../dist/ops/forwards.service.js');
const { planSteps } = require('../dist/config/wazo-config.js');
const { createWazo, T } = require('./fake-wazo.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC' }, PART = { id: 'p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };
const U1 = '00000001-aaaa-4aaa-8aaa-000000000001', U2 = '00000002-aaaa-4aaa-8aaa-000000000002';
const G = { id: 1, uuid: 'grp-1' };
const rule = (id, mode, ext, on = {}) => ({ id, name: `R${id}`, mode, enabled: true, extensions: [ext], users: [], groups: [], outcalls: [], ...on });

test('sans règle l’appel passe ; la règle de la personne passe avant celle de son groupe, puis celle de la sortie', () => {
  assert.equal(decide([], U1, [G], 1, '0033'), null);
  const out = rule(1, 'deny', '_00.', { outcalls: [{ id: 1 }] }), grp = rule(2, 'allow', '_00.', { groups: [{ uuid: 'grp-1' }] }), me = rule(3, 'deny', '_00.', { users: [{ uuid: U1 }] });
  assert.equal(decide([out], U1, [G], 1, '0044207').by.id, 1);
  assert.equal(decide([out], U1, [G], 2, '0044207'), null, 'autre sortie : la règle ne compte pas');
  assert.equal(decide([out, grp], U1, [G], 1, '0044207').ok, true, 'le groupe autorise avant la sortie');
  assert.equal(decide([out, grp], U1, [], 1, '0044207').ok, false, 'hors du groupe');
  assert.equal(decide([out, grp, me], U1, [G], 1, '0044207').by.id, 3, 'sa règle passe en premier');
  assert.equal(decide([me], U1, [], 1, '0612345678'), null, 'numéro non concerné');
});

test('autoriser l’emporte au même niveau, une règle coupée ne compte pas, le code est signalé', () => {
  const deny = rule(1, 'deny', '_0X.', { users: [{ uuid: U1 }], password: '1234' }), yes = rule(2, 'allow', '_0X.', { users: [{ uuid: U1 }] });
  assert.equal(decide([deny, yes], U1, [], 1, '0612345678').ok, true);
  assert.equal(decide([deny, { ...yes, enabled: false }], U1, [], 1, '0612345678').ok, false);
  const can = canCall([deny], U1, [], [{ id: 1, name: 'S', enabled: true, trunks: 1, patterns: [{ exten: '_0XXXXXXXXX', context: 'c' }] }], () => true);
  assert.equal(can.find((c) => c.k === 'mobile').st, 'pin');
  assert.deepEqual(can.find((c) => c.k === 'monde'), { k: 'monde', l: 'Hors Europe', st: 'no', why: 'Aucune sortie' });
});

function setup(user = GC) {
  const W = createWazo(), log = [];
  const svc = new ForwardsService({ client: { update: async () => {} } }, W.wazo, { log: async (e) => log.push(e) }, { get: async () => ({ id: 'c1', wazoTenantUuid: T, meta: {} }), postes: async () => W.postes() });
  return { W, log, svc, user };
}

test('fiche : ce que la personne peut appeler et les règles qui la touchent', async () => {
  const { svc } = setup();
  const r = await svc.rights(GC, 'c1', U1);
  const st = Object.fromEntries(r.can.map((c) => [c.k, c.st]));
  assert.deepEqual(st, { fixe: 'ok', mobile: 'ok', europe: 'no', monde: 'no', surtaxe: 'no' });
  assert.equal(r.can.find((c) => c.k === 'surtaxe').why, 'Bloquer les surtaxés');
  assert.deepEqual(r.rules[0].routes, ['Sortie France']);
  assert.ok(r.rules.every((x) => !x.direct));
});

test('appliquer puis retirer une règle : seul le lien de la personne change, et c’est tracé', async () => {
  const { svc, W, log } = setup();
  const r = await svc.setRight(GC, 'c1', U1, 1, true, '');
  assert.equal(r.rules.find((x) => x.id === 1).direct, true);
  assert.ok(W.wazo.calls.includes(`PUT /confd/1.1/users/${U1}/callpermissions/1`));
  assert.equal((await svc.rights(GC, 'c1', U2)).rules.find((x) => x.id === 1).direct, false);
  const n = W.wazo.calls.filter((c) => c.startsWith('PUT')).length;
  await svc.setRight(GC, 'c1', U1, 1, true, '');
  assert.equal(W.wazo.calls.filter((c) => c.startsWith('PUT')).length, n, 'déjà appliquée : rien n’est renvoyé');
  assert.equal((await svc.setRight(GC, 'c1', U1, 1, false, '')).rules.find((x) => x.id === 1).direct, false);
  assert.deepEqual(log.map((l) => l.action), ['Droit d’appel appliqué', 'Droit d’appel retiré']);
});

test('un partenaire ne touche pas à une règle qui autorise ; personne ou règle inconnue : introuvable', async () => {
  const { svc, W } = setup();
  await assert.rejects(svc.setRight(PART, 'c1', U1, 3, true, ''), /équipes GC/);
  await assert.rejects(svc.setRight(GC, 'c1', U1, 99, true, ''), (e) => e.getStatus() === 404);
  await assert.rejects(svc.setRight(GC, 'c1', 'ffffffff-aaaa-4aaa-8aaa-000000000001', 1, true, ''), (e) => e.getStatus() === 404);
  assert.ok(!W.wazo.calls.some((c) => c.startsWith('PUT')));
});

// ===== Messagerie personnelle =====
const cfg = (vm) => ({ grp: [], files: [], svi: [], vm, snd: [], nums: [], plan: { open: null, closed: null, hor: '' }, hor: [], users: [{ key: U1, who: 'Accueil', ext: '101' }], uo: {}, xu: [], hid: [] });
const ctx = { tenant: 'T', context: 'ctx', raw: { ivr: new Map(), vms: new Map() }, userIdByUuid: new Map([[U1, 1]]), userUuidById: new Map([[1, U1]]), sndPath: new Map(), sndByPath: new Map(), mohName: new Map(), mohByName: new Map() };
async function publish(P, D) {
  const calls = [];
  const w = { get: async (p) => ({ id: 42, name: 'x', number: '101', max_messages: 50, ask_password: true, language: 'fr_FR' }), put: async (p, b) => { calls.push(['PUT', p, b]); }, post: async (p, b) => { calls.push(['POST', p, b]); return { id: 42 }; }, call: async (m, p) => { calls.push([m, p]); } };
  const { steps, ids } = planSteps(w, P, D, ctx, {});
  for (const s of steps.filter((x) => /essagerie|[Bb]oîte/.test(x.l))) await s.run();
  return { calls, ids };
}
const box = (o) => ({ id: `vu${U1}`, name: 'Accueil', kind: 'perso', ext: '101', owners: [U1], mail: true, email: '', greet: '', ...o });

test('messagerie activée : créée pour la personne, réglages envoyés seulement s’il y en a', async () => {
  const a = await publish(cfg([]), cfg([box()]));
  assert.deepEqual(a.calls.map((c) => c.slice(0, 2)), [['POST', `/confd/1.1/users/${U1}/voicemails`]]);
  assert.equal(a.ids.get(`vu${U1}`), 'v42', 'les liens du brouillon visent la vraie boîte');
  const b = await publish(cfg([]), cfg([box({ email: 'accueil@arcades.fr', del: true })]));
  const put = b.calls.find((c) => c[0] === 'PUT');
  assert.equal(put[1], '/confd/1.1/voicemails/42');
  assert.equal(put[2].email, 'accueil@arcades.fr'); assert.equal(put[2].delete_messages, true); assert.equal(put[2].max_messages, 50, 'réglage non touché : valeur de Wazo');
});

test('boîte neuve : code non demandé, sauf si on l’active ; boîte en place : réglage gardé', async () => {
  const asked = (r) => r.calls.map((c) => c[2].ask_password);
  assert.deepEqual(asked(await publish(cfg([]), cfg([box()]))), [false]);
  assert.deepEqual(asked(await publish(cfg([]), cfg([box({ maxm: 200 })]))), [false, false], 'un autre réglage touché ne réactive pas le code');
  assert.deepEqual(asked(await publish(cfg([]), cfg([box({ ask: true })]))), [true, true]);
  const grp = (o) => box({ id: 'new-v-1', kind: 'grp', ext: '8600', ...o });
  assert.deepEqual(asked(await publish(cfg([]), cfg([grp()]))), [false]);
  assert.deepEqual(asked(await publish(cfg([]), cfg([grp({ ask: true })]))), [true]);
  const own = box({ id: 'v7', ask: true });
  assert.deepEqual((await publish(cfg([own]), cfg([own]))).calls, [], 'rien n’est renvoyé à une boîte en place');
  assert.deepEqual(asked(await publish(cfg([own]), cfg([{ ...own, maxm: 200 }]))), [true]);
});

test('boîte partagée neuve : les réglages faits avant la première publication partent à sa création', async () => {
  const grp = (o) => box({ id: 'new-v-1', kind: 'grp', ext: '8600', ...o });
  const made = async (o) => { const { calls } = await publish(cfg([]), cfg([grp(o)])); assert.equal(calls.length, 1, 'un seul appel'); return calls[0][2]; };
  assert.deepEqual(await made({}), { name: 'Accueil', number: '8600', context: 'ctx', language: 'fr_FR', email: null, attach_audio: false, delete_messages: false, ask_password: false });
  const b = await made({ email: 'accueil@arcades.fr', del: true, maxm: 200, lang: 'en_US' });
  assert.deepEqual([b.email, b.attach_audio, b.delete_messages, b.max_messages, b.language], ['accueil@arcades.fr', true, true, 200, 'en_US']);
  const c = await made({ email: 'accueil@arcades.fr', attach: false, del: true, maxm: 0 });
  assert.deepEqual([c.attach_audio, c.delete_messages, c.max_messages], [false, false, null], 'sans pièce jointe, le message n’est pas supprimé ; 0 : sans limite');
  assert.match((await made({ ext: '' })).number, /^8\d{3}$/);
});

test('messagerie coupée : la boîte de la personne est retirée, pas une autre', async () => {
  const own = box({ id: 'v7' }), other = { ...box({ id: 'v8' }), kind: 'grp' };
  const { calls } = await publish(cfg([own, other]), cfg([other]));
  assert.deepEqual(calls, [['DELETE', `/confd/1.1/users/${U1}/voicemails`], ['DELETE', '/confd/1.1/voicemails/7']]);
});
