// Postes : mot de passe propre à chaque poste, consultation sécurisée, préparation depuis le stock.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DevicesService, genPassword, normMac, cfgId } = require('../dist/devices/devices.service.js');
const { sipEndpoint } = require('../dist/config/wazo-config.js');
const { createProvd } = require('./fake-provd.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC' }, PART = { id: 'p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };
const A = 'a'.repeat(32), B = 'b'.repeat(32);
function setup() {
  const f = createProvd(); const log = [];
  const auth = { confirmCode: async (_u, code) => { if (code !== '123456') throw Object.assign(new Error('Code incorrect'), { getStatus: () => 403 }); } };
  const s = new DevicesService(f.wazo, { log: async (e) => log.push(e.action) }, auth, { get: async (_u, id) => ({ c1: { id: 'c1', wazoTenantUuid: 'T1' }, c2: { id: 'c2', wazoTenantUuid: 'T2' } })[id] });
  return { s, f, log };
}

test('mots de passe et adresses MAC', () => {
  const p = genPassword(); assert.equal(p.length, 16); assert.match(p, /^[A-Za-z2-9]+$/); assert.notEqual(p, genPassword());
  assert.equal(normMac('80-5E-C0-55-08-0D'), '80:5e:c0:55:08:0d'); assert.equal(normMac('805ec055080d'), '80:5e:c0:55:08:0d');
  assert.throws(() => normMac('80:5e:c0'), /MAC invalide/);
});

test('lien de provisioning', async () => {
  const { s } = setup();
  assert.deepEqual(await s.provisioning(GC, 'c1'), { url: 'http://51.210.247.63:8667', ready: true });
});

test('donner un mot de passe propre au poste puis le consulter avec un code', async () => {
  const { s, f, log } = setup();
  assert.deepEqual(await s.access(GC, 'c1', A), { secured: false, username: 'admin' });
  const shared = await s.reveal(GC, 'c1', A, '123456', '');
  assert.equal(shared.shared, true); assert.equal(shared.password, 'CommunCommun1234');
  await s.secure(GC, 'c1', A, '');
  assert.equal(f.devices[0].template_id, cfgId(A)); assert.deepEqual(f.configs[cfgId(A)].parent_ids, ['defaultconfigdevice']);
  assert.ok(f.syncs.includes(A), 'le poste est resynchronisé');
  const own = await s.reveal(GC, 'c1', A, '123456', '');
  assert.equal(own.shared, false); assert.equal(own.password, f.configs[cfgId(A)].raw_config.admin_password); assert.notEqual(own.password, 'CommunCommun1234');
  await s.secure(GC, 'c1', A, '');
  assert.notEqual(f.configs[cfgId(A)].raw_config.admin_password, own.password, 'changer le mot de passe en donne un nouveau');
  assert.ok(!log.some((l) => /[A-Za-z0-9]{16}/.test(l)), 'jamais de mot de passe dans le journal');
  assert.ok(log.includes('Mot de passe du poste consulté'));
});

test('consultation : GC seulement, code obligatoire, jamais le poste d’un autre client', async () => {
  const { s } = setup();
  await assert.rejects(s.reveal(PART, 'c1', A, '123456', ''), (e) => e.getStatus() === 403);
  await assert.rejects(s.reveal(GC, 'c1', A, '000000', ''), /Code incorrect/);
  await assert.rejects(s.reveal(GC, 'c1', B, '123456', ''), (e) => e.getStatus() === 404);
  await assert.rejects(s.secure(GC, 'c2', A, ''), (e) => e.getStatus() === 404);
});

test('préparer un poste depuis le stock', async () => {
  const { s, f } = setup();
  const r = await s.prepare(GC, 'c1', { mac: '80-5E-C0-AA-BB-CC', sn: '1234567890', model: 'T46S', lineId: 11 }, '');
  assert.equal(r.mac, '80:5e:c0:aa:bb:cc'); assert.equal(r.assigned, true);
  const d = f.devices.find((x) => x.mac === r.mac);
  assert.equal(d.sn, '1234567890'); assert.equal(d.template_id, cfgId(d.id)); assert.equal(f.lines[1].device_id, d.id);
  await assert.rejects(s.prepare(GC, 'c1', { mac: '80:5e:c0:aa:bb:cc' }, ''), (e) => e.getStatus() === 409);
  await assert.rejects(s.prepare(GC, 'c1', { mac: '00:00:00:00:00:01', lineId: 10 }, ''), /déjà un poste/);
  const u = await s.prepare(GC, 'c1', { mac: '24:9a:d8:00:00:02' }, '');
  assert.equal(f.unalloc.length, 0, 'un poste déjà détecté sur le réseau est rattaché au client'); assert.equal(u.assigned, false);
  await assert.rejects(s.prepare(PART, 'c1', { mac: '11:22:33:44:55:66' }, ''), (e) => e.getStatus() === 403);
});

test('nouvelle ligne SIP : identifiant égal au nom, mot de passe, modèle NAT du client', async () => {
  const w = { get: async () => ({ items: [{ uuid: 'tpl-global', label: 'global' }] }) };
  const e = await sipEndpoint(w, 'T9', 'Dr Morin');
  assert.equal(e.auth_section_options[0][1], e.name);
  assert.equal(e.auth_section_options[1][0], 'password'); assert.equal(e.auth_section_options[1][1].length, 20);
  assert.deepEqual(e.templates, [{ uuid: 'tpl-global' }]);
});
