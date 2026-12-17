// Postes : dissocier, remplacer un poste en panne, supprimer. Contre le faux confd/provd.
// Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DevicesService, cfgId } = require('../dist/devices/devices.service.js');
const { createProvd } = require('./fake-provd.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC' }, PART = { id: 'p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };
const A = 'a'.repeat(32), B = 'b'.repeat(32), C = 'c'.repeat(32);
function setup() {
  const f = createProvd(); const log = [];
  const auth = { confirmCode: async (_u, code) => { if (code !== '123456') throw Object.assign(new Error('Code incorrect'), { getStatus: () => 403 }); } };
  const s = new DevicesService(f.wazo, { log: async (e) => log.push(e) }, auth, { get: async (_u, id) => { const c = ({ c1: { id: 'c1', wazoTenantUuid: 'T1' }, c2: { id: 'c2', wazoTenantUuid: 'T2' } })[id]; if (!c) throw Object.assign(new Error('404'), { getStatus: () => 404 }); return c; } });
  return { s, f, log, acts: () => log.map((e) => e.action) };
}
const lineOf = (f, id) => f.lines.find((l) => l.id === id);

test('dissocier : la ligne reste, le poste repart en attente et perd sa configuration propre', async () => {
  const { s, f, log } = setup();
  await s.secure(GC, 'c1', A, '');
  assert.ok(f.configs[cfgId(A)]);
  const r = await s.dissociate(GC, 'c1', A, '10.0.0.1');
  assert.deepEqual(r, { ok: true, lines: 1, rest: 0 });
  assert.equal(lineOf(f, 10).device_id, null, 'la ligne n’a plus de poste');
  assert.ok(f.devices.find((d) => d.id === A), 'le poste reste chez le client');
  assert.equal(f.devices.find((d) => d.id === A).status, 'autoprov');
  assert.equal(f.configs[cfgId(A)], undefined, 'configuration propre retirée');
  const e = log.at(-1);
  assert.equal(e.action, 'Poste dissocié de sa ligne'); assert.match(e.target, /80:5e:c0:55:08:0d.*ligne 120, Accueil/); assert.equal(e.ip, '10.0.0.1');
  await assert.rejects(s.dissociate(GC, 'c1', A, ''), /aucune ligne/);
});

test('dissocier, remplacer, supprimer : réservé à GC, hors périmètre = 404', async () => {
  const { s, f } = setup();
  await assert.rejects(s.dissociate(PART, 'c1', A, ''), (e) => e.getStatus() === 403);
  await assert.rejects(s.replace(PART, 'c1', A, { mac: '80:5e:c0:00:00:99' }, ''), (e) => e.getStatus() === 403);
  await assert.rejects(s.remove(PART, 'c1', A, '80:5e:c0:55:08:0d', ''), (e) => e.getStatus() === 403);
  await assert.rejects(s.candidates(PART, 'c1', A), (e) => e.getStatus() === 403);
  // Poste d'un autre client : comme s'il n'existait pas.
  await assert.rejects(s.dissociate(GC, 'c1', B, ''), (e) => e.getStatus() === 404);
  await assert.rejects(s.remove(GC, 'c1', B, '00:15:65:00:00:01', ''), (e) => e.getStatus() === 404);
  await assert.rejects(s.replace(GC, 'c2', A, { mac: '80:5e:c0:00:00:99' }, ''), (e) => e.getStatus() === 404);
  await assert.rejects(s.dissociate(GC, 'c1', '../x', ''), (e) => e.getStatus() === 404);
  assert.equal(lineOf(f, 10).device_id, A, 'rien n’a bougé');
});

test('remplacer par une adresse MAC : le nouveau reprend la ligne et le mot de passe de l’ancien', async () => {
  const { s, f, log } = setup();
  await s.secure(GC, 'c1', A, '');
  const before = { ...f.configs[cfgId(A)].raw_config };
  const r = await s.replace(GC, 'c1', A, { mac: '80-5E-C0-99-00-01', removeOld: true }, '');
  assert.equal(r.ok, true); assert.equal(r.password, 'conservé'); assert.equal(r.oldRemoved, true); assert.equal(r.mac, '80:5e:c0:99:00:01');
  const neo = f.devices.find((d) => d.mac === '80:5e:c0:99:00:01');
  assert.equal(lineOf(f, 10).device_id, neo.id, 'la ligne est sur le nouveau poste');
  assert.equal(neo.template_id, cfgId(neo.id));
  const raw = f.configs[cfgId(neo.id)].raw_config;
  assert.equal(raw.admin_password, before.admin_password, 'même mot de passe d’administration');
  assert.equal(raw.user_password, before.user_password);
  assert.ok(raw.ntp_enabled, 'l’heure du client suit aussi');
  assert.ok(!f.devices.some((d) => d.id === A), 'ancien poste supprimé'); assert.equal(f.configs[cfgId(A)], undefined);
  assert.ok(f.syncs.includes(neo.id), 'le nouveau poste reçoit sa configuration');
  // Toujours consultable de façon sécurisée, sur le nouveau poste.
  const pw = await s.reveal(GC, 'c1', neo.id, '123456', '');
  assert.equal(pw.shared, false); assert.equal(pw.password, before.admin_password);
  const e = log.find((x) => x.action === 'Poste remplacé');
  assert.match(e.target, /80:5e:c0:55:08:0d par 80:5e:c0:99:00:01/); assert.deepEqual(e.after, { motDePasse: 'conservé', ancienPoste: 'supprimé' });
  assert.ok(!JSON.stringify(log).includes(before.admin_password), 'jamais de mot de passe dans l’historique');
});

test('remplacer par un poste détecté sur le réseau : sans mot de passe propre, le nouveau en reçoit un', async () => {
  const { s, f } = setup();
  const cand = await s.candidates(GC, 'c1', A);
  assert.deepEqual(cand.map((c) => [c.id, c.src]), [[C, 'reseau']]);
  const r = await s.replace(GC, 'c1', A, { deviceId: C }, '');
  assert.equal(r.password, 'nouveau'); assert.equal(r.oldRemoved, false);
  assert.equal(f.unalloc.length, 0, 'le poste détecté est rattaché au client');
  assert.equal(lineOf(f, 10).device_id, C);
  assert.ok(f.configs[cfgId(C)].raw_config.admin_password); assert.notEqual(f.configs[cfgId(C)].raw_config.admin_password, 'CommunCommun1234');
  const old = f.devices.find((d) => d.id === A);
  assert.equal(old.status, 'autoprov', 'l’ancien poste repart en attente');
  assert.deepEqual((await s.candidates(GC, 'c1', C)).map((c) => c.id), [A], 'et peut à son tour servir');
});

test('remplacer : erreurs claires, retour en arrière si Wazo refuse', async () => {
  const { s, f, log } = setup();
  await assert.rejects(s.replace(GC, 'c1', A, {}, ''), /Choisis le poste/);
  await assert.rejects(s.replace(GC, 'c1', A, { mac: '80:5e:c0' }, ''), /MAC invalide/);
  await assert.rejects(s.replace(GC, 'c1', A, { mac: '80:5e:c0:55:08:0d' }, ''), /même que l’ancien/);
  await assert.rejects(s.replace(GC, 'c1', A, { mac: '00:15:65:00:00:01' }, ''), (e) => e.getStatus() === 409, 'poste d’un autre client');
  await assert.rejects(s.replace(GC, 'c1', A, { deviceId: B }, ''), (e) => e.getStatus() === 404);
  await assert.rejects(s.replace(GC, 'c1', A, { deviceId: 'zz' }, ''), /introuvable/);
  // Ligne 11 libre : un poste sans ligne ne se « remplace » pas.
  const spare = await s.prepare(GC, 'c1', { mac: '80:5e:c0:00:00:42' }, '');
  await assert.rejects(s.replace(GC, 'c1', spare.id, { mac: '80:5e:c0:00:00:43' }, ''), /aucune ligne/);
  // Remplaçant déjà en service sur une autre ligne.
  const busy = await s.prepare(GC, 'c1', { mac: '80:5e:c0:00:00:44', lineId: 11 }, '');
  await assert.rejects(s.replace(GC, 'c1', A, { deviceId: busy.id }, ''), /déjà attribué/);
  // Wazo refuse l'association : la ligne revient sur l'ancien poste, avec son mot de passe.
  await s.secure(GC, 'c1', A, '');
  const pw = f.configs[cfgId(A)].raw_config.admin_password;
  f.failAssoc.add(10);
  await assert.rejects(s.replace(GC, 'c1', A, { mac: '80:5e:c0:00:00:45' }, ''), /refus simulé/);
  f.failAssoc.clear();
  assert.equal(lineOf(f, 10).device_id, A, 'la ligne est revenue');
  assert.equal(f.configs[cfgId(A)].raw_config.admin_password, pw, 'mot de passe intact');
  const e = log.at(-1); assert.equal(e.action, 'Poste remplacé'); assert.equal(e.ok, false); assert.match(e.after.erreur, /refus simulé/);
});

test('supprimer : confirmation explicite par l’adresse MAC, ligne conservée', async () => {
  const { s, f, acts } = setup();
  await s.secure(GC, 'c1', A, '');
  await assert.rejects(s.remove(GC, 'c1', A, '', ''), /Confirmation manquante/);
  await assert.rejects(s.remove(GC, 'c1', A, '80:5e:c0:55:08:0e', ''), /Confirmation manquante/);
  assert.ok(f.devices.some((d) => d.id === A));
  assert.deepEqual(await s.remove(GC, 'c1', A, '80-5E-C0-55-08-0D', ''), { ok: true });
  assert.ok(!f.devices.some((d) => d.id === A)); assert.deepEqual(f.deleted, [A]);
  assert.equal(lineOf(f, 10).device_id, null, 'la ligne et l’utilisateur restent');
  assert.equal(f.configs[cfgId(A)], undefined);
  assert.equal(acts().at(-1), 'Poste supprimé');
  await assert.rejects(s.remove(GC, 'c1', A, '80:5e:c0:55:08:0d', ''), (e) => e.getStatus() === 404);
});
