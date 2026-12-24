// « Pourquoi ça ne sonne pas ? » : l'état en direct lu dans Wazo.
// Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DiagService, failDest } = require('../dist/ops/diag.service.js');

const GC = { id: 'gc', name: 'Q', kind: 'GC' }, PART = { id: 'p', name: 'P', kind: 'PARTNER', partnerId: 'p1' };
const off = { enabled: false, raw: '', dest: null, warn: null };
const poste = (lineId, userUuid, st) => ({ lineId, userUuid, st, detail: st });
function setup({ states = [['s1', 'Not in use']], regs = [[1, true]], trunks = [1], register = true, calld = true, fallbacks = {} } = {}) {
  const get = async (p) => {
    p = p.split('?')[0]; let m;
    if (p === '/confd/1.1/lines') return { items: [1, 2, 3, 4].map((id) => ({ id, endpoint_sip: { name: `s${id}` } })) };
    if (p === '/confd/1.1/users') return { items: [{ id: 1, uuid: 'a' }, { id: 2, uuid: 'b' }] };
    if (p === '/confd/1.1/trunks') return { items: trunks.map((id) => ({ id, endpoint_sip: { uuid: `e${id}`, label: `Opérateur ${id}` } })) };
    if (p === '/calld/1.0/trunks') { if (!calld) throw new Error('503'); return { items: regs.map(([id, registered]) => ({ id, registered })) }; }
    if (p.startsWith('/confd/1.1/endpoints/sip/')) return { registration_section_options: register ? [['server_uri', 'sip:op.example'], ['client_uri', 'sip:x@op.example']] : [] };
    if ((m = p.match(/users\/(\w+)\/fallbacks/))) return fallbacks[m[1]] ?? {};
    throw new Error(p);
  };
  const person = (uuid, x = {}) => ({ uuid, ext: uuid === 'a' ? '101' : '102', dnd: false, fwd: { unconditional: off, busy: off, noanswer: off }, ...x });
  const people = [person('a', { fwd: { unconditional: { enabled: true, raw: '102', dest: { type: 'user', uuid: 'b', label: 'B' }, warn: null }, busy: off, noanswer: { enabled: true, raw: '*97101', dest: { type: 'vm', label: 'Messagerie' }, warn: null } } }), person('b', { dnd: true })];
  const svc = new DiagService({ get, endpointStates: async () => new Map(states) }, { get: async () => ({ id: 'c1', wazoTenantUuid: 'T', meta: {} }), postes: async () => [poste(1, 'a', 'none'), poste(2, 'b', 'off'), poste(3, 'b', 'fail')] },
    { board: async () => ({ people, out: { ok: true, msg: null, canLink: true } }) });
  return svc;
}

test('postes : un softphone enregistré sonne, le meilleur téléphone compte', async () => {
  const r = await setup().live(GC, 'c1'); const [a, b] = r.users;
  assert.equal(a.st, 'ok'); assert.equal(b.st, 'off'); assert.equal(b.dnd, true);
  assert.deepEqual(a.unc, { l: 'B', warn: null, dest: { t: 'user', id: 'b' } }); assert.deepEqual(a.rna, { l: 'une messagerie', warn: null, dest: null });
  assert.deepEqual(r.out, { ok: true, msg: null });
});
test('sans réponse d’Asterisk, un poste est « inconnu », pas « hors ligne »', async () => {
  assert.equal((await setup({ states: [] }).live(GC, 'c1')).users[1].st, 'inconnu');
});
test('repli « injoignable »', async () => {
  const r = await setup({ fallbacks: { b: { fail_destination: { type: 'user', user_id: 1 } } } }).live(GC, 'c1'); assert.deepEqual(r.users[1].fail, { t: 'user', id: 'a' });
  assert.equal(failDest({ type: 'none' }, new Map()), null); assert.deepEqual(failDest({ type: 'group', group_id: 4 }, new Map()), { t: 'grp', id: 'g4' });
});
test('trunk : enregistré, coupé, en partie, sans enregistrement, sans statut', async () => {
  const s = async (o) => (await setup(o).live(GC, 'c1')).trunk.s;
  assert.equal(await s({}), 'ok'); assert.equal(await s({ regs: [[1, false]] }), 'bad');
  assert.equal(await s({ trunks: [1, 2], regs: [[1, true], [2, false]] }), 'warn');
  assert.equal(await s({ register: false, regs: [[1, false]] }), 'unknown');
  assert.equal(await s({ calld: false }), 'unknown'); assert.equal(await s({ trunks: [] }), 'unknown');
});
test('un partenaire ne voit ni le nom du trunk ni son détail', async () => {
  const r = await setup({ regs: [[1, false]] }).live(PART, 'c1');
  assert.deepEqual(r.trunk, { s: 'bad', l: 'Liaison opérateur coupée', d: '' }); assert.ok(!JSON.stringify(r).includes('Opérateur 1'));
});
