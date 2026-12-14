// Touches programmables : contrôle strict des entrées et correspondance avec wazo-confd.
// Lancer après `npm run build` : node --test test/
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../dist/ops/funckeys.catalog.js');
const { FunckeysService } = require('../dist/ops/funckeys.service.js');
const { createWazo, T } = require('./fake-wazo.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC', partnerId: null };
const uid = (i) => `0000000${i}-aaaa-4aaa-8aaa-00000000000${i}`;

// Le faux Wazo commun, complété des listes utiles aux touches (groupes, files, agents,
// filtrages au format réel de confd) et du PUT global des touches d'un utilisateur.
function setup() {
  const w = createWazo(); const log = []; const puts = [];
  const extra = {
    '/confd/1.1/groups': { items: [{ id: 7, name: 'grp7', label: 'Accueil', extensions: [{ exten: '600' }] }] },
    '/confd/1.1/queues': { items: [{ id: 3, name: 'hotline', label: 'Hotline', extensions: [{ exten: '3000' }] }] },
    '/confd/1.1/agents': { items: [{ id: 9, number: '1001', firstname: 'Dr', lastname: 'Morin' }] },
    '/confd/1.1/callfilters': { items: [{ id: 1, name: 'Dr Morin', recipients: { users: [{ uuid: uid(3), firstname: 'Dr', lastname: 'Morin' }] }, surrogates: { users: [{ uuid: uid(1), member_id: 42, firstname: 'Accueil', lastname: '' }] } }] },
  };
  const orig = w.wazo.call.bind(w.wazo);
  w.wazo.call = async (method, path, opts = {}) => {
    const p = path.split('?')[0]; let m;
    if (method === 'GET' && extra[p]) { w.wazo.calls.push(`GET ${path}`); return extra[p]; }
    if (method === 'PUT' && (m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)\/funckeys$/))) {
      w.wazo.calls.push(`PUT ${path}`); puts.push(opts.body);
      const seen = new Set(Object.values(opts.body.keys).map((k) => JSON.stringify(k.destination)));
      if (seen.size !== Object.keys(opts.body.keys).length) throw new Error('Wazo : destination en double');
      w.keys()[m[1]] = JSON.parse(JSON.stringify(opts.body.keys)); return;
    }
    if (method === 'PUT' && (m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)\/funckeys\/(\d+)$/))) puts.push(opts.body);
    return orig(method, path, opts);
  };
  const svc = new FunckeysService(w.wazo, { log: async (e) => log.push(e) }, { get: async () => ({ id: 'c1', wazoTenantUuid: T }), postes: async () => w.postes() });
  return { svc, w, log, puts };
}
const REFS = {
  me: 1, users: [{ id: 1, who: 'Accueil' }, { id: 2, who: 'Dr Lefèvre' }], groups: [{ id: 7, name: 'Accueil' }], queues: [{ id: 3, name: 'Hotline' }],
  conferences: [{ id: 1, name: 'Réunion' }], pagings: [{ id: 1, name: 'Tout le cabinet' }], parkings: [{ id: 1, name: 'Parking', num: '700', start: 701, end: 706 }, { id: 2, name: 'Sans numéro', start: 1, end: 2 }],
  agents: [{ id: 9, who: 'Dr Morin' }], filters: [{ memberId: 42, name: 'Dr Morin', who: 'Accueil' }],
};
const SAMPLE = {
  user: { target: 2 }, custom: { exten: '06 12 34 56 78' }, group: { target: 7 }, queue: { target: 3 }, conference: { target: 1 }, paging: { target: 1 },
  forward: { action: 'busy', exten: '0241000000' }, service: { action: 'enablednd' }, transfer: { action: 'attended' }, parking: { target: 1 },
  park_position: { target: 1, position: 703 }, onlinerec: {}, groupmember: { target: 7, action: 'toggle' }, agent: { target: 9, action: 'login' }, bsfilter: { target: 42 },
};

test('chaque type de touche Wazo se construit, et seulement avec ses propres champs', () => {
  assert.deepEqual(Object.keys(SAMPLE).sort(), [...C.FK_TYPES].sort());
  for (const type of C.FK_TYPES) {
    const d = C.buildDestination({ type, ...SAMPLE[type], extra: 'x' }, REFS);
    assert.equal(d.type, type);
    assert.ok(!('extra' in d) && !('target' in d), type);
    assert.deepEqual(C.cleanDestination(d), d, `${type} relu à l’identique`);
  }
  assert.deepEqual(C.buildDestination({ type: 'custom', exten: '06 12 34 56 78' }, REFS), { type: 'custom', exten: '0612345678' });
  assert.deepEqual(C.buildDestination({ type: 'park_position', target: 1, position: 703 }, REFS), { type: 'park_position', parking_lot_id: 1, position: 703 });
  assert.deepEqual(C.buildDestination({ type: 'forward', action: 'unconditional' }, REFS), { type: 'forward', forward: 'unconditional' });
});

test('les entrées non prévues sont refusées', () => {
  const no = (i, re) => assert.throws(() => C.buildDestination(i, REFS), re);
  no({ type: 'application' }, /Type de touche/);
  no({ type: 'user', target: 1 }, /lui-même/);
  no({ type: 'user', target: 99 }, /introuvable/);
  no({ type: 'group', target: '7' }, /introuvable/);
  no({ type: 'custom', exten: '0899;Dial(SIP/x)' }, /Numéro invalide/);
  no({ type: 'custom', exten: '12#' }, /Numéro invalide/);
  no({ type: 'custom' }, /numéro/);
  no({ type: 'service', action: 'shell' }, /Service/);
  no({ type: 'service', action: 'login' }, /Service/);
  no({ type: 'forward', action: 'all' }, /renvoi/);
  no({ type: 'agent', target: 9, action: 'join' }, /agent/);
  no({ type: 'park_position', target: 1, position: 720 }, /Place hors du parking/);
  no({ type: 'parking', target: 2 }, /pas de numéro/);
  no({ type: 'bsfilter', target: 43 }, /ne concerne pas/);
  assert.throws(() => C.cleanLabel('Accueil;Dial'), /Libellé/);
  assert.throws(() => C.cleanLabel('a\nb'), /Libellé/);
  assert.throws(() => C.cleanLabel('x'.repeat(41)), /Libellé/);
  assert.equal(C.cleanLabel('  Dr Morin  '), 'Dr Morin');
  assert.equal(C.cleanLabel('   '), null);
  assert.equal(C.cleanDestination({ type: 'evil', exten: '1' }), null);
  assert.deepEqual(C.cleanDestination({ type: 'user', user_id: 2, href: 'http://x', user_firstname: 'A' }), { type: 'user', user_id: 2 });
});

test('la supervision suit les règles de Wazo', () => {
  assert.ok(C.supportsBlf({ type: 'user' }) && C.supportsBlf({ type: 'forward' }) && C.supportsBlf({ type: 'service', service: 'enablednd' }));
  assert.ok(!C.supportsBlf({ type: 'transfer' }) && !C.supportsBlf({ type: 'group' }) && !C.supportsBlf({ type: 'service', service: 'vmusermsg' }));
});

test('lecture : touches décrites, touche vers soi signalée, listes de choix du client', async () => {
  const { svc } = setup();
  const v = await svc.view(GC, 'c1', uid(1));
  assert.equal(v.sel.who, 'Accueil');
  assert.deepEqual(v.keys.map((k) => k.pos), [1, 2, 5]);
  assert.ok(v.keys.find((k) => k.pos === 1).self);
  assert.equal(v.keys.find((k) => k.pos === 5).title, 'Renvoi immédiat');
  assert.deepEqual(v.refs.groups.map((g) => g.name), ['Accueil']);
  assert.deepEqual(v.refs.filters, [{ memberId: 42, name: 'Dr Morin', who: 'Accueil' }]);
  assert.ok(!v.refs.filters.some((f) => f.memberId !== 42));
});

test('ajouter, modifier, supprimer : écrit dans Wazo et tracé', async () => {
  const { svc, w, log, puts } = setup();
  let v = await svc.save(GC, 'c1', uid(1), 3, { type: 'custom', exten: '0612345678', blf: true, label: '' }, '');
  assert.deepEqual(puts.at(-1), { blf: true, label: '0612345678', destination: { type: 'custom', exten: '0612345678' } });
  assert.equal(log.at(-1).action, 'Touche ajoutée');
  assert.equal(log.at(-1).target, 'Accueil · touche 3');
  v = await svc.save(GC, 'c1', uid(1), 3, { type: 'transfer', action: 'blind', blf: true, label: 'Transférer' }, '');
  assert.deepEqual(puts.at(-1), { blf: false, label: 'Transférer', destination: { type: 'transfer', transfer: 'blind' } }, 'pas de supervision sur un transfert');
  assert.equal(log.at(-1).action, 'Touche modifiée');
  await assert.rejects(svc.save(GC, 'c1', uid(1), 4, { type: 'transfer', action: 'blind' }, ''), /déjà en position 3/);
  await assert.rejects(svc.save(GC, 'c1', uid(1), 4, { type: 'user', target: 1 }, ''), /lui-même/);
  await assert.rejects(svc.save(GC, 'c1', uid(1), 0, { type: 'onlinerec' }, ''), /Position/);
  v = await svc.remove(GC, 'c1', uid(1), 5, '');
  assert.ok(!v.keys.some((k) => k.pos === 5));
  assert.equal(log.at(-1).action, 'Touche supprimée');
  await assert.rejects(svc.remove(GC, 'c1', uid(1), 9, ''), (e) => e.getStatus() === 404);
  assert.ok(w.wazo.calls.includes(`DELETE /confd/1.1/users/${uid(1)}/funckeys/5`));
});

test('un utilisateur d’un autre client est introuvable', async () => {
  const { svc } = setup();
  await assert.rejects(svc.save(GC, 'c1', '99999999-aaaa-4aaa-8aaa-999999999999', 3, { type: 'onlinerec' }, ''), (e) => e.getStatus() === 404);
  await assert.rejects(svc.move(GC, 'c1', '99999999-aaaa-4aaa-8aaa-999999999999', 1, 2, ''), (e) => e.getStatus() === 404);
});

test('glisser-déposer : déplacement vers une place libre et échange', async () => {
  const { svc, w, log, puts } = setup();
  let v = await svc.move(GC, 'c1', uid(1), 2, 7, '');
  assert.deepEqual(v.keys.map((k) => k.pos), [1, 5, 7]);
  assert.equal(v.keys.find((k) => k.pos === 7).title, 'Dr Lefèvre');
  assert.equal(log.at(-1).action, 'Touche déplacée');
  assert.ok(!JSON.stringify(puts.at(-1)).includes('user_firstname'), 'seuls les champs d’entrée repartent vers Wazo');
  v = await svc.move(GC, 'c1', uid(1), 7, 5, '');
  assert.equal(v.keys.find((k) => k.pos === 5).title, 'Dr Lefèvre');
  assert.equal(v.keys.find((k) => k.pos === 7).title, 'Renvoi immédiat');
  assert.equal(log.at(-1).action, 'Touches échangées');
  // Une touche du modèle partagé ne bouge pas depuis le poste.
  w.keys()[uid(1)][9] = { blf: false, label: 'Modèle', inherited: true, destination: { type: 'service', service: 'pickup' } };
  await assert.rejects(svc.move(GC, 'c1', uid(1), 9, 3, ''), /modèle partagé/);
  await assert.rejects(svc.move(GC, 'c1', uid(1), 5, 9, ''), /modèle partagé/);
  await assert.rejects(svc.remove(GC, 'c1', uid(1), 9, ''), /modèle de touches partagé/);
  v = await svc.move(GC, 'c1', uid(1), 5, 3, '');
  assert.ok(!('9' in puts.at(-1).keys), 'les touches du modèle ne sont pas recopiées sur le poste');
});

test('le formulaire HTTP refuse les champs et valeurs non prévus', async () => {
  const { validate } = require('class-validator');
  const { plainToInstance } = require('class-transformer');
  const { FunckeyDto, MoveDto } = require('../dist/ops/funckeys.controller.js');
  const check = async (Cls, o) => (await validate(plainToInstance(Cls, o), { whitelist: true, forbidNonWhitelisted: true })).length;
  assert.equal(await check(FunckeyDto, { type: 'custom', exten: '0612345678', blf: false, label: 'Maman' }), 0);
  assert.equal(await check(FunckeyDto, { type: 'forward', action: 'busy' }), 0);
  assert.ok(await check(FunckeyDto, { type: 'application' }));
  assert.ok(await check(FunckeyDto, { type: 'custom', exten: '1', destination: { type: 'custom', exten: '1' } }), 'champ inconnu');
  assert.ok(await check(FunckeyDto, { type: 'service', action: 'rm -rf' }));
  assert.ok(await check(FunckeyDto, { type: 'custom', label: 'a;b' }));
  assert.ok(await check(FunckeyDto, { type: 'user', target: '2' }));
  assert.ok(await check(FunckeyDto, { type: 'user', blf: 'true' }));
  assert.equal(await check(MoveDto, { from: 1, to: 120 }), 0);
  assert.ok(await check(MoveDto, { from: 0, to: 121 }));
});
