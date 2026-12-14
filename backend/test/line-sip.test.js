// Avancé des lignes SIP : liste blanche, valeurs, héritage du modèle, options posées hors Telora gardées.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../dist/ops/line-sip.rules.js');
const { LineSipService } = require('../dist/ops/line-sip.service.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC' }, PART = { id: 'p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };
const TR = '11111111-2222-3333-4444-555555555555';

function setup() {
  const ep = { uuid: 'ep1', name: 'abcdefghij', label: 'Accueil', templates: [{ uuid: 'g1', label: 'global' }], transport: { uuid: TR },
    endpoint_section_options: [['allow', '!all,alaw'], ['dtmf_mode', 'inband'], ['set_var', 'X=1'], ['callerid', '"Accueil" <120>']],
    aor_section_options: [['max_contacts', '1'], ['contact', 'sip:x@1.2.3.4']], auth_section_options: [['username', 'abcdefghij'], ['password', 'Secret123Secret']] };
  const puts = []; const log = [];
  const wazo = {
    async get(p, t) {
      if (p === '/confd/1.1/lines/10' && t === 'T1') return { id: 10, extensions: [{ exten: '120' }], users: [{ firstname: 'Accueil', lastname: '' }], endpoint_sip: { uuid: 'ep1' } };
      if (p === '/confd/1.1/lines/11' && t === 'T1') return { id: 11, extensions: [{ exten: '121' }], endpoint_custom: { id: 3 } };
      if (p === '/confd/1.1/endpoints/sip/ep1') return JSON.parse(JSON.stringify(ep));
      if (p === '/confd/1.1/endpoints/sip/templates/g1') return { uuid: 'g1', endpoint_section_options: [['rewrite_contact', 'yes'], ['allow', '!all,alaw,ulaw']], aor_section_options: [['qualify_frequency', '60']] };
      if (p === '/confd/1.1/sip/transports') return { items: [{ uuid: TR, name: 'transport-udp' }, { uuid: '99999999-2222-3333-4444-555555555555', name: 'transport-tls' }] };
      throw Object.assign(new Error('404'), { status: 404 });
    },
    async put(p, b, t) { puts.push({ p, b, t }); Object.assign(ep, b); },
  };
  const clients = { get: async (_u, id) => ({ c1: { id: 'c1', wazoTenantUuid: 'T1' }, c2: { id: 'c2', wazoTenantUuid: 'T2' } })[id] };
  return { s: new LineSipService(wazo, { log: async (e) => log.push(e) }, clients), puts, log, ep };
}

test('règles : liste blanche et valeurs', () => {
  assert.equal(R.checkLineOpt('endpoint', 'dtmf_mode', 'info'), null);
  assert.match(R.checkLineOpt('endpoint', 'set_var', 'X=1'), /non autorisée/);
  assert.match(R.checkLineOpt('endpoint', 'context', 'x'), /non autorisée/);
  assert.match(R.checkLineOpt('aor', 'contact', 'sip:x@1.2.3.4'), /non autorisée/);
  assert.match(R.checkLineOpt('endpoint', 'dtmf_mode', 'rfc2833'), /rfc4733/);
  assert.match(R.checkLineOpt('aor', 'max_contacts', 'deux'), /entier/);
  assert.match(R.checkLineOpt('endpoint', 'direct_media', 'peut-être'), /yes ou no/);
  assert.equal(R.checkLineOpt('endpoint', 'contact_permit', '10.0.0.0/8, 192.168.1.20'), null);
  assert.match(R.checkLineOpt('endpoint', 'contact_deny', 'tout le monde'), /adresses IP/);
  assert.match(R.checkLineOpt('endpoint', 'language', 'fr\nset_var=x'), /retour à la ligne/);
  assert.throws(() => R.checkLineInput({}, ['alaw', 'pcm']), /codec inconnu/);
});

test('lecture : options de Telora, options posées dans Wazo, héritage du modèle, jamais le mot de passe', async () => {
  const { s } = setup();
  await assert.rejects(s.read(PART, 'c1', 10), /Réservé/);
  await assert.rejects(s.read(GC, 'c2', 10), /introuvable/, 'ligne d’un autre client');
  await assert.rejects(s.read(GC, 'c1', 11), /pas une ligne SIP/);
  const r = await s.read(GC, 'c1', 10);
  assert.deepEqual(r.own, { endpoint: [{ k: 'dtmf_mode', v: 'inband' }], aor: [{ k: 'max_contacts', v: '1' }] });
  assert.deepEqual(r.foreign.endpoint.map((x) => x.k), ['set_var', 'callerid']); assert.deepEqual(r.foreign.aor.map((x) => x.k), ['contact']);
  assert.deepEqual(r.codecs, ['alaw']); assert.deepEqual(r.tpl.codecs, ['alaw', 'ulaw']); assert.equal(r.tpl.endpoint.rewrite_contact, 'yes');
  assert.equal(r.transport, TR); assert.equal(r.line.ext, '120');
  assert.ok(!JSON.stringify(r).includes('Secret123Secret'), 'aucun mot de passe renvoyé');
});

test('écriture : options remplacées, le reste gardé, codecs hérités, transport vérifié', async () => {
  const { s, puts, log } = setup();
  await s.save(GC, 'c1', 10, { opts: { endpoint: [{ k: 'dtmf_mode', v: 'rfc4733' }, { k: 'media_encryption', v: 'sdes' }], aor: [{ k: 'max_contacts', v: '3' }] }, codecs: [] }, '');
  const b = puts[0].b;
  assert.deepEqual(b.endpoint_section_options, [['set_var', 'X=1'], ['callerid', '"Accueil" <120>'], ['dtmf_mode', 'rfc4733'], ['media_encryption', 'sdes']], 'codecs vides : ceux du modèle');
  assert.deepEqual(b.aor_section_options, [['contact', 'sip:x@1.2.3.4'], ['max_contacts', '3']]);
  assert.deepEqual(b.auth_section_options, [['username', 'abcdefghij'], ['password', 'Secret123Secret']], 'mot de passe SIP intact');
  assert.equal(puts[0].t, 'T1'); assert.deepEqual(b.transport, { uuid: TR });
  assert.ok(!JSON.stringify(log).includes('Secret123Secret'), 'jamais de mot de passe dans le journal');
  await s.save(GC, 'c1', 10, { opts: {}, codecs: ['g722', 'alaw'], transport: '99999999-2222-3333-4444-555555555555' }, '');
  assert.deepEqual(puts[1].b.endpoint_section_options.at(-1), ['allow', '!all,g722,alaw']); assert.equal(puts[1].b.transport.uuid, '99999999-2222-3333-4444-555555555555');
  await assert.rejects(s.save(GC, 'c1', 10, { opts: {}, codecs: [], transport: '00000000-2222-3333-4444-555555555555' }, ''), /Transport inconnu/);
  await assert.rejects(s.save(GC, 'c1', 10, { opts: { endpoint: [{ k: 'set_var', v: 'CALLERID(num)=0890' }] }, codecs: [] }, ''), /non autorisée/);
  assert.equal(puts.length, 2);
});
