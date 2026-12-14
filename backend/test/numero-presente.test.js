// Fiche utilisateur : numéro présenté en sortie, e-mail et mobile. Lecture depuis Wazo,
// brouillon, publication (planSteps) et validation. Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readConfig, planSteps } = require('../dist/config/wazo-config.js');
const { normCidValue, normEmail, normMobile, userFieldErrors } = require('../dist/config/user-fields.js');
const { ConfigService } = require('../dist/config/config.service.js');

const U1 = '11111111-aaaa-4aaa-8aaa-000000000001', U2 = '11111111-aaaa-4aaa-8aaa-000000000002';
function fakeWazo({ internal = false } = {}) {
  const users = [
    { id: 1, uuid: U1, firstname: 'Accueil', lastname: '', email: 'accueil@arcades.fr', mobile_phone_number: null, outgoing_caller_id: 'default', lines: [{ id: 10, extensions: [{ exten: '101' }] }] },
    { id: 2, uuid: U2, firstname: 'Dr', lastname: 'Morin', email: null, mobile_phone_number: '0611223344', outgoing_caller_id: '"Dr Morin" <0241873013>', lines: [{ id: 11, extensions: [{ exten: '102' }] }] },
  ];
  const outcalls = [{ id: 1, name: 'Sortie France', internal_caller_id: internal }];
  const puts = [];
  const w = {
    puts,
    async get(p) {
      const path = p.split('?')[0]; let m;
      if (path === '/confd/1.1/users') return { items: users };
      if ((m = path.match(/^\/confd\/1\.1\/users\/([\w-]+)\/fallbacks$/))) return { noanswer_destination: null };
      if ((m = path.match(/^\/confd\/1\.1\/users\/([\w-]+)$/))) return JSON.parse(JSON.stringify(users.find((u) => u.uuid === m[1])));
      if (path === '/confd/1.1/outcalls') return { items: outcalls };
      if ((m = path.match(/^\/confd\/1\.1\/outcalls\/(\d+)$/))) return { ...outcalls.find((o) => o.id === Number(m[1])) };
      if (path === '/confd/1.1/incalls') return { items: [{ id: 1, extensions: [{ exten: '0241873012' }], destination: { type: 'user', user_id: 1 }, schedules: [] }, { id: 2, extensions: [{ exten: '0241873013' }], destination: { type: 'user', user_id: 2 }, schedules: [] }] };
      if (path === '/confd/1.1/sounds') return { items: [] };
      if (path === '/confd/1.1/schedules') return { items: [{ id: 1, name: 'Bureaux', open_periods: [], exceptional_periods: [] }] };
      return { items: [] };
    },
    async put(p, b) {
      puts.push([p, b]); let m;
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)$/))) Object.assign(users.find((u) => u.uuid === m[1]), b);
      if ((m = p.match(/^\/confd\/1\.1\/outcalls\/(\d+)$/))) Object.assign(outcalls.find((o) => o.id === Number(m[1])), b);
    },
    async post() { return {}; }, async call() {},
  };
  return { w, users, outcalls };
}
const client = { wazoTenantUuid: 'T', wazoContext: 'ctx', mainNumber: '02 41 87 30 12', meta: {} };
const J = (o) => JSON.parse(JSON.stringify(o));
async function run(steps) { for (const s of steps) await s.run(); return steps.map((s) => s.l); }

test('formats : numéro présenté, e-mail, mobile', () => {
  assert.equal(normCidValue('default'), 'default'); assert.equal(normCidValue(''), 'default'); assert.equal(normCidValue(null), 'default');
  assert.equal(normCidValue('anonymous'), 'anonymous');
  assert.equal(normCidValue('02 41 87 30 13'), '0241873013'); assert.equal(normCidValue('+33 2 41 87 30 13'), '0241873013');
  assert.equal(normCidValue('"Dr Morin" <0241873013>'), '0241873013'); assert.equal(normCidValue('<+33241873013>'), '0241873013');
  assert.equal(normCidValue('+44 20 7946 0958'), '+442079460958');
  for (const bad of ['123', '0041873013x', '1241873013', 'Dr Morin', '+33', '06123456789']) assert.equal(normCidValue(bad), null, bad);
  assert.equal(normEmail(' a.b@exemple.fr '), 'a.b@exemple.fr'); assert.equal(normEmail(''), '');
  for (const bad of ['a@b', 'pas un mail', 'a@@b.fr', 'a b@c.fr', '"x"@y.fr']) assert.equal(normEmail(bad), null, bad);
  assert.equal(normMobile('06 11 22 33 44'), '0611223344'); assert.equal(normMobile('+33 6 11 22 33 44'), '+33611223344'); assert.equal(normMobile(''), '');
  for (const bad of ['06', 'abc', '06*11', '+33 6 11 22 33 44 55 66 77']) assert.equal(normMobile(bad), null, bad);
});

test('lecture depuis Wazo : numéro présenté, e-mail et mobile de chaque utilisateur', async () => {
  const { w } = fakeWazo();
  const { cfg, ctx } = await readConfig(w, client, []);
  assert.deepEqual(cfg.uo[U1], { cid: 'default', email: 'accueil@arcades.fr', mob: '' });
  assert.deepEqual(cfg.uo[U2], { cid: '0241873013', email: '', mob: '0611223344' });
  assert.deepEqual(ctx.internalOutcalls, []);
});

test('publication : seuls les champs changés partent vers Wazo, avec un libellé clair', async () => {
  const { w, users } = fakeWazo();
  const { cfg: P, ctx } = await readConfig(w, client, []);
  const D = J(P);
  assert.equal(planSteps(w, P, D, ctx, {}).steps.length, 0, 'brouillon identique : rien à faire');
  D.uo[U1].cid = '02 41 87 30 12'; D.uo[U1].mob = '06 99 88 77 66';
  D.uo[U2].cid = 'anonymous'; D.uo[U2].email = 'morin@arcades.fr';
  const labels = await run(planSteps(w, P, D, ctx, {}).steps);
  assert.deepEqual(labels, ['Utilisateur Accueil : numéro présenté 02 41 87 30 12, mobile', 'Utilisateur Dr Morin : numéro présenté masqué, e-mail']);
  assert.equal(users[0].outgoing_caller_id, '0241873012'); assert.equal(users[0].mobile_phone_number, '0699887766'); assert.equal(users[0].email, 'accueil@arcades.fr');
  assert.equal(users[1].outgoing_caller_id, 'anonymous'); assert.equal(users[1].email, 'morin@arcades.fr');
  assert.equal(users[1].firstname, 'Dr', 'le reste de la fiche Wazo est renvoyé tel quel');
  // Retour au numéro principal (celui de la sortie), e-mail et mobile retirés.
  const { cfg: P2 } = await readConfig(w, client, []);
  const D2 = J(P2); D2.uo[U1].cid = 'default'; D2.uo[U1].mob = ''; D2.uo[U2].email = '';
  assert.deepEqual(await run(planSteps(w, P2, D2, ctx, {}).steps), ['Utilisateur Accueil : numéro présenté numéro principal, mobile retiré', 'Utilisateur Dr Morin : e-mail retiré']);
  assert.equal(users[0].outgoing_caller_id, 'default'); assert.equal(users[0].mobile_phone_number, null); assert.equal(users[1].email, null);
});

test('brouillon ancien (sans ces champs) : rien n’est écrasé ; même numéro écrit autrement : rien', async () => {
  const { w } = fakeWazo();
  const { cfg: P, ctx } = await readConfig(w, client, []);
  const D = J(P); D.uo = {};
  assert.equal(planSteps(w, P, D, ctx, {}).steps.length, 0);
  const D2 = J(P); D2.uo[U2].cid = '02 41 87 30 13'; D2.uo[U2].mob = '06 11 22 33 44';
  assert.equal(planSteps(w, P, D2, ctx, {}).steps.length, 0);
});

test('sortie réglée sur « numéro interne » : repassée en numéro normal dès qu’un utilisateur a le sien', async () => {
  const { w, outcalls } = fakeWazo({ internal: true });
  const { cfg: P, ctx } = await readConfig(w, client, []);
  assert.deepEqual(ctx.internalOutcalls, [1]);
  // Dr Morin a déjà son propre numéro : la sortie doit le laisser passer.
  const labels = await run(planSteps(w, P, J(P), ctx, {}).steps);
  assert.deepEqual(labels, ['Sortie 1 : numéro présenté propre à chaque utilisateur']);
  assert.equal(outcalls[0].internal_caller_id, false);
  // Tout le monde sur le numéro principal : on ne touche pas à la sortie.
  const { w: w2 } = fakeWazo({ internal: true });
  const r2 = await readConfig(w2, client, []);
  const D = J(r2.cfg); D.uo[U2].cid = 'default';
  assert.deepEqual(planSteps(w2, r2.cfg, D, r2.ctx, {}).steps.map((s) => s.l), ['Utilisateur Dr Morin : numéro présenté numéro principal']);
});

test('nouvel utilisateur du brouillon : ses champs partent après sa création', async () => {
  const { w } = fakeWazo();
  const { cfg: P, ctx } = await readConfig(w, client, []);
  const D = J(P); D.xu.push({ key: 'new-u-x', who: 'Compta', ext: '' }); D.uo['new-u-x'] = { cid: '0241873012', email: 'compta@arcades.fr' };
  const labels = planSteps(w, P, D, ctx, {}).steps.map((s) => s.l);
  assert.ok(labels.indexOf('Utilisateur Compta : numéro présenté 02 41 87 30 12, e-mail') > labels.indexOf('Création de l’utilisateur Compta'));
});

test('valeurs invalides : refusées avant publication, et l’étape échoue si elles passent', async () => {
  const { w } = fakeWazo();
  const { cfg: P, ctx } = await readConfig(w, client, []);
  const D = J(P); D.uo[U1].cid = '12345'; D.uo[U1].email = 'pas-un-mail'; D.uo[U2].mob = 'abc';
  const errs = userFieldErrors(D);
  assert.deepEqual(errs, ['Accueil : numéro présenté invalide (10 chiffres, par exemple 02 41 63 55 70)', 'Accueil : adresse e-mail invalide', 'Dr Morin : numéro de mobile invalide']);
  const { steps } = planSteps(w, P, D, ctx, {});
  await assert.rejects(steps[0].run(), /numéro présenté, e-mail invalide/);
  // Utilisateur retiré dans le brouillon : ignoré.
  D.hid.push(U1, U2); assert.deepEqual(userFieldErrors(D), []);
});

test('publication refusée (400) tant qu’un champ est invalide', async () => {
  const { w } = fakeWazo();
  const draft = { data: null };
  const db = { configDraft: { findUnique: async () => draft }, closure: { findFirst: async () => null } };
  const svc = new ConfigService(db, w, { log: async () => undefined }, { get: async () => ({ id: 'c1', ...client }), postes: async () => [] });
  const { cfg } = await readConfig(w, client, []);
  draft.data = J(cfg); draft.data.uo[U1].email = 'x@';
  await assert.rejects(svc.publish({ id: 'gc', name: 'Q', kind: 'GC' }, 'c1', [], ''), (e) => e.getStatus() === 400 && /adresse e-mail invalide/.test(e.message));
});
