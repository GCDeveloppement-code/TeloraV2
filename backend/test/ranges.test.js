// Plages de numéros du contexte : un groupe en 602 ne doit plus être refusé par Wazo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../dist/config/wazo-ranges.js');

function fake(ctx, exts = []) {
  const calls = [];
  const w = {
    async get(path) {
      calls.push(['GET', path]);
      if (path.startsWith('/confd/1.1/contexts')) return { items: [ctx] };
      if (path.startsWith('/confd/1.1/extensions')) return { items: exts };
      return {};
    },
    async put(path, body) { calls.push(['PUT', path, body]); if (path === `/confd/1.1/contexts/${ctx.id}`) Object.assign(ctx, body); },
    async post(path, body) { calls.push(['POST', path, body]); const e = { id: 99, ...body }; exts.push(e); return e; },
    async del(path) { calls.push(['DELETE', path]); },
  };
  return { w, calls };
}
const CTX = () => ({ id: 3, name: 'ctx-int', user_ranges: [{ start: '100', end: '199' }] });

test('un groupe hors plage ouvre la centaine puis crée le numéro', async () => {
  const c = CTX(); const { w, calls } = fake(c);
  const e = await R.claimExten(w, 't', 'ctx-int', 'group', '602');
  assert.equal(e.id, 99);
  assert.deepEqual(c.group_ranges, [{ start: '600', end: '699' }]);
  assert.deepEqual(c.user_ranges, [{ start: '100', end: '199' }]);
  const put = calls.find((x) => x[0] === 'PUT');
  assert.deepEqual(Object.keys(put[2]), ['group_ranges']);
});

test('plage déjà couverte : aucune modification du contexte', async () => {
  const c = { ...CTX(), group_ranges: [{ start: '600', end: '699' }] }; const { w, calls } = fake(c);
  await R.claimExten(w, 't', 'ctx-int', 'group', '650');
  assert.ok(!calls.some((x) => x[0] === 'PUT'));
});

test('numéro orphelin réutilisé, numéro pris refusé clairement', async () => {
  const { w, calls } = fake(CTX(), [{ id: 7, exten: '602', context: 'ctx-int' }]);
  assert.equal((await R.claimExten(w, 't', 'ctx-int', 'group', '602')).id, 7);
  assert.ok(!calls.some((x) => x[0] === 'POST'));
  const b = fake(CTX(), [{ id: 8, exten: '602', context: 'ctx-int', group: { id: 1, label: 'Accueil' } }]);
  await assert.rejects(R.claimExten(b.w, 't', 'ctx-int', 'group', '602'), /déjà pris par le groupe Accueil/);
});

test('changement de numéro d’un utilisateur hors plage', async () => {
  const c = CTX(); const { w, calls } = fake(c);
  await R.moveExten(w, 't', { id: 5, context: 'ctx-int' }, 'user', '210');
  assert.deepEqual(c.user_ranges.at(-1), { start: '200', end: '299' });
  assert.deepEqual(calls.at(-1), ['PUT', '/confd/1.1/extensions/5', { exten: '210', context: 'ctx-int' }]);
});
