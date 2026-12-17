// Groupe d'interception automatique : adoption d'un groupe existant, jamais de doublon.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { syncAllPickup, isAllPickup } = require('../dist/ops/pickup-all.js');

const U = ['a', 'b', 'c'].map((uuid) => ({ uuid }));
function wazo(groups) {
  const calls = [];
  const w = {
    get: async (p) => {
      if (p.startsWith('/confd/1.1/users')) return { items: U };
      if (p === '/confd/1.1/callpickups') return { items: groups };
      const g = groups.find((x) => p === `/confd/1.1/callpickups/${x.id}`); return g ?? null;
    },
    post: async (p, body) => { calls.push(['POST', p]); const g = { id: 99, ...body, interceptors: { users: [] }, targets: { users: [] } }; groups.push(g); return g; },
    put: async (p, body) => { calls.push(['PUT', p]); const g = groups.find((x) => p.startsWith(`/confd/1.1/callpickups/${x.id}`)); if (/interceptors/.test(p)) g.interceptors = body; else if (/targets/.test(p)) g.targets = body; else Object.assign(g, body); },
  };
  return { w, calls };
}

test('groupe « tous » existant (autre casse) : adopté, renommé, pas de doublon', async () => {
  const groups = [{ id: 1, name: 'tous', interceptors: { users: [U[0]] }, targets: { users: [] } }];
  const { w, calls } = wazo(groups);
  assert.equal(await syncAllPickup(w, 't'), 1);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].name, 'Tous');
  assert.equal(groups[0].interceptors.users.length, 3);
  assert.ok(!calls.some(([m]) => m === 'POST'));
});

test('groupe avec un autre nom mais contenant tout le monde : adopté', async () => {
  const groups = [{ id: 5, name: 'Équipe', interceptors: { users: U }, targets: { users: U } }];
  const { w, calls } = wazo(groups);
  assert.equal(await syncAllPickup(w, 't'), 5);
  assert.equal(groups.length, 1);
  assert.ok(!calls.length);
  assert.equal(await isAllPickup(w, 't', groups[0]), true);
});

test('aucun groupe : « Tous » est créé et rempli', async () => {
  const groups = [{ id: 2, name: 'Arcades', interceptors: { users: [U[0]] }, targets: { users: [U[1]] } }];
  const { w } = wazo(groups);
  assert.equal(await syncAllPickup(w, 't'), 99);
  assert.equal(groups.length, 2);
  assert.equal(await isAllPickup(w, 't', groups[0]), false);
});
