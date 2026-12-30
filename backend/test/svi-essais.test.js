// SVI : trois essais avant « Après 3 erreurs », et une seule annonce, rejouée.
// Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ConfigService } = require('../dist/config/config.service.js');
const { sviSounds } = require('../dist/config/wazo-config.js');

const J = (o) => JSON.parse(JSON.stringify(o));
function setup(ivr) {
  const db = { ivr: [{ id: 31, name: 'Menu', timeout: 5, max_tries: 3, greeting_sound: null, menu_sound: 'silence/1', choices: [], timeout_destination: { type: 'hangup' }, invalid_destination: null, abort_destination: null, ...ivr }] };
  const wazo = {
    async get(p) { const m = /\/ivr(?:\/(\d+))?$/.exec(p.split('?')[0]); return !m ? { items: [] } : m[1] ? J(db.ivr.find((x) => x.id === +m[1])) : { items: J(db.ivr) }; },
    async put(p, b) { const m = /\/ivr\/(\d+)$/.exec(p); if (m) Object.assign(db.ivr.find((x) => x.id === +m[1]), J(b)); },
    async post(p, b) { if (p.endsWith('/ivr')) db.ivr.push({ id: 32, ...J(b) }); return { id: 32 }; }, async call() {},
  };
  const client = { id: 'c1', wazoTenantUuid: 'T', wazoContext: 'ctx', mainNumber: '', meta: {} };
  const st = { draft: null };
  const prisma = {
    client: { update: async ({ data }) => Object.assign(client, J(data)), findUniqueOrThrow: async () => client },
    configDraft: { findUnique: async () => st.draft && { data: J(st.draft) }, upsert: async ({ update }) => { st.draft = J(update.data); }, deleteMany: async () => { st.draft = null; }, update: async ({ data }) => { st.draft = J(data.data); } },
    configVersion: { findMany: async () => [], create: async () => ({}) }, closure: { findFirst: async () => null },
  };
  const cfg = new ConfigService(prisma, wazo, { log: async () => {} }, { get: async () => client, postes: async () => [] });
  const U = { id: 'u', name: 'Q' };
  const read = async () => J((await cfg.get(U, 'c1')).published);
  return { db, read, edit: async (fn) => { const D = await read(); fn(D); await cfg.saveDraft(U, 'c1', D); assert.equal((await cfg.publish(U, 'c1', [], '')).ok, true); } };
}

test('la destination « Après 3 erreurs » passe par abort, pas par invalid', async () => {
  const x = setup({ invalid_destination: { type: 'hangup' } });
  assert.deepEqual((await x.read()).svi[0].invalid, { t: 'hang' }, 'un ancien SVI est relu');
  await x.edit((D) => { D.svi[0].name = 'Accueil'; });
  assert.equal(x.db.ivr[0].invalid_destination, null);
  assert.equal(x.db.ivr[0].abort_destination.type, 'hangup');
  assert.deepEqual((await x.read()).svi[0].invalid, { t: 'hang' }, 'relu à l’identique après publication');
  await x.edit((D) => { D.svi[0].invalid = null; });
  assert.equal(x.db.ivr[0].abort_destination, null);
  assert.equal((await x.read()).svi[0].invalid, null);
});

test('un SVI créé dans Telora laisse aussi trois essais', async () => {
  const x = setup({});
  await x.edit((D) => { D.svi.push({ ...J(D.svi[0]), id: 'new-i-1', name: 'Neuf', invalid: { t: 'hang' } }); });
  const n = x.db.ivr[1];
  assert.deepEqual([n.max_tries, n.invalid_destination, n.abort_destination.type], [3, null, 'hangup']);
});

test('l’annonce va dans le menu : jouée une fois, rejouée après une erreur', () => {
  const s = (g, m, path, had = !!g) => { const r = sviSounds({ greeting_sound: g, menu_sound: m }, path, had); return [r.greeting_sound, r.menu_sound]; };
  assert.deepEqual(s(null, 'silence/1', 'A'), [null, 'A']);
  assert.deepEqual(s('A', 'A', 'A'), [null, 'A'], 'plus jouée deux fois');
  assert.deepEqual(s('A', 'A', 'B'), [null, 'B'], 'l’ancienne ne reste pas');
  assert.deepEqual(s(null, 'A', 'B', true), [null, 'B']);
  assert.deepEqual(s('A', 'A', undefined), [null, 'silence/1']);
  assert.deepEqual(s('bienvenue', 'choix', 'B'), ['B', 'choix'], 'deux sons réglés dans Wazo restent séparés');
  assert.deepEqual(s(null, 'inconnu', undefined, false), [null, 'inconnu'], 'un son que Telora ne connaît pas est gardé');
  assert.deepEqual(s('inconnu', 'choix', undefined, false), ['inconnu', 'choix']);
});
