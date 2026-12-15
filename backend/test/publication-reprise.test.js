// Publication : champ obsolète call_record_enabled de Wazo, et reprise après une
// publication interrompue (utilisateurs déjà créés ni affichés deux fois ni recréés).
// Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readConfig, planSteps, settleDraft, remapIds } = require('../dist/config/wazo-config.js');

const U1 = '22222222-aaaa-4aaa-8aaa-000000000001';
function fakeWazo() {
  const users = [{ id: 1, uuid: U1, firstname: 'T87W', lastname: '', email: null, mobile_phone_number: null, outgoing_caller_id: 'default',
    call_record_enabled: false, call_record_incoming_external_enabled: false, call_record_outgoing_external_enabled: false, lines: [{ id: 10, extensions: [{ exten: '125' }] }] }];
  const posts = [];
  const w = {
    async get(p) {
      const path = p.split('?')[0]; let m;
      if (path === '/confd/1.1/users') return { items: users };
      if ((m = path.match(/^\/confd\/1\.1\/users\/([\w-]+)\/fallbacks$/))) return { noanswer_destination: null };
      if ((m = path.match(/^\/confd\/1\.1\/users\/([\w-]+)$/))) return JSON.parse(JSON.stringify(users.find((u) => u.uuid === m[1])));
      if (path === '/confd/1.1/schedules') return { items: [{ id: 1, name: 'Bureaux', open_periods: [], exceptional_periods: [] }] };
      return { items: [] };
    },
    async put(p, b) {
      let m;
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)$/))) {
        // Comportement réel de confd : le champ obsolète est refusé avec les nouveaux.
        if ('call_record_enabled' in b && Object.keys(b).some((k) => /^call_record_.+_enabled$/.test(k))) throw new Error('400 call_record_enabled is deprecated');
        Object.assign(users.find((u) => u.uuid === m[1]), b);
      }
    },
    async post(p, b) { posts.push([p, b]); return { id: 99, uuid: 'nouveau-uuid' }; }, async call() {},
  };
  return { w, users, posts };
}
const client = { wazoTenantUuid: 'T', wazoContext: 'ctx', mainNumber: '02 02 02 02 02', meta: {} };
const J = (o) => JSON.parse(JSON.stringify(o));

test('numéro présenté : le PUT ne renvoie pas call_record_enabled, Wazo accepte', async () => {
  const { w, users } = fakeWazo();
  const { cfg: P, ctx } = await readConfig(w, client, []);
  const D = J(P); D.uo[U1].cid = '09 78 24 17 87';
  for (const s of planSteps(w, P, D, ctx, {}).steps) await s.run();
  assert.equal(users[0].outgoing_caller_id, '0978241787');
  assert.equal(users[0].call_record_incoming_external_enabled, false, 'les réglages d’enregistrement restent');
});

test('reprise : un utilisateur déjà créé n’est ni en double ni recréé', async () => {
  const { w, posts } = fakeWazo();
  const { cfg: P, ctx } = await readConfig(w, client, []);
  // Brouillon resté après une publication interrompue : l'ajout porte déjà l'uuid Wazo.
  const D = J(P); D.users = []; D.xu = [{ key: U1, who: 'T87W', ext: '125' }, { key: 'new-u-abc', who: 'Nouveau', ext: '130' }];
  const S = settleDraft(D, P);
  assert.deepEqual(S.xu.map((x) => x.key), ['new-u-abc']);
  assert.deepEqual(S.users.map((u) => u.key), [U1]);
  const labels = planSteps(w, P, S, ctx, {}).steps.map((s) => s.l);
  assert.ok(!labels.includes('Création de l’utilisateur T87W'));
  assert.ok(labels.includes('Création de l’utilisateur Nouveau'));
  assert.equal(posts.length, 0);
  assert.deepEqual(remapIds({ devices: { 'new-u-abc': { mac: 'aa' } } }, new Map([['new-u-abc', 'u2']])), { devices: { u2: { mac: 'aa' } } });
});
