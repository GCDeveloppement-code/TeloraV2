// Numéros d'urgence : jamais attribués comme numéros internes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const E = require('../dist/common/emergency.js');

test('plages internes de 100 à 199 sans les numéros d’urgence', () => {
  const r = E.userRanges(100, 199);
  assert.deepEqual(r, [
    { start: '100', end: '111' }, { start: '113', end: '113' }, { start: '116', end: '118' },
    { start: '120', end: '190' }, { start: '192', end: '195' }, { start: '198', end: '199' },
  ]);
  const all = r.flatMap(({ start, end }) => Array.from({ length: +end - +start + 1 }, (_, i) => String(+start + i)));
  for (const n of ['112', '114', '115', '119', '191', '196', '197']) assert.ok(!all.includes(n), n);
  assert.equal(all.length, 100 - 7);
});

test('brouillon : un numéro interne d’urgence est repéré, où qu’il soit', () => {
  assert.deepEqual(E.emergencyExtens({ grp: [{ ext: '600' }], xu: [{ ext: '101' }], uo: { u1: { ext: '101' } } }), []);
  assert.deepEqual(E.emergencyExtens({ grp: [{ ext: '115' }], xu: [{ ext: '112' }], files: [], uo: { u1: { ext: '18' } } }).sort(), ['112', '115', '18']);
});

test('plage ouverte à la volée : jamais sur un numéro d’urgence', () => {
  const R = require('../dist/config/wazo-ranges.js');
  assert.deepEqual(R.block('150'), E.userRanges(100, 199));
  assert.deepEqual(R.block('602'), [{ start: '600', end: '699' }]);
  assert.ok(!R.contextRanges().user_ranges.some((r) => +r.start <= 112 && 112 <= +r.end));
});
