// Annuaires téléphoniques contre un faux wazo-dird. Lancer après `npm run build`.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PhonebookService, parseCsv, e164, clean } = require('../dist/phonebook/phonebook.service.js');
const { createDird } = require('./fake-dird.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC', partnerId: null };
const CLIENTS = { c1: { id: 'c1', wazoTenantUuid: 'T1' }, c2: { id: 'c2', wazoTenantUuid: 'T2' } };
function setup() {
  const d = createDird(); const log = [];
  const s = new PhonebookService(d.wazo, { log: async (e) => log.push(e.action) }, { get: async (_u, id) => { if (!CLIENTS[id]) throw Object.assign(new Error('404'), { status: 404 }); return CLIENTS[id]; } });
  return { s, d, log };
}

test('numéros au format international et contrôle des contacts', () => {
  assert.equal(e164('02 41 87 30 12'), '+33241873012');
  assert.equal(e164('0033 6 12 34 56 78'), '+33612345678');
  assert.equal(e164('+44 20 7946 0000'), '+442079460000');
  const c = clean({ firstname: 'Jean', lastname: 'Durand', company: 'Labo', number: '02 41 55 66 77' });
  assert.equal(c.display_name, 'Jean Durand (Labo)'); assert.equal(c.number_e164, '+33241556677');
  assert.equal(clean({ company: 'Pharmacie', mobile: '06 00 00 00 00' }).display_name, 'Pharmacie');
  assert.throws(() => clean({ number: '0241' }), /nom ou une société/);
  assert.throws(() => clean({ lastname: 'X' }), /numéro/);
});

test('lecture des CSV d’Excel (point-virgule, guillemets, accents)', () => {
  const r = parseCsv('﻿Prénom;Nom;Société;Téléphone;Mobile;E-mail\r\nJean;Durand;"Labo ""Bio""; Ouest";02 41 55 66 77;;jean@labo.fr\r\n\r\n;;Pharmacie;0240112233;;\r\n');
  assert.equal(r.length, 2); assert.equal(r[0].company, 'Labo "Bio"; Ouest'); assert.equal(r[1].number, '0240112233');
  assert.equal(parseCsv('name,phone\nA,1').length, 0 + 1);
  assert.throws(() => parseCsv('Nom;Ville\nA;B'), /Téléphone ou Mobile/);
});

test('créer un annuaire le rend visible sur les postes, le supprimer le retire', async () => {
  const { s, d, log } = setup();
  const r = await s.create(GC, 'c1', { name: 'Fournisseurs' }, '');
  const b = r.books[0];
  assert.equal(b.name, 'Fournisseurs'); assert.equal(b.onPhones, true);
  const src = d.sources[0];
  assert.deepEqual(src.first_matched_columns, ['number', 'number_e164', 'mobile', 'mobile_e164']);
  assert.ok(d.prof('T1').services.reverse.sources.some((x) => x.uuid === src.uuid), 'utilisé pour le nom des appelants');
  await s.remove(GC, 'c1', b.uuid, '');
  assert.equal(d.sources.length, 0); assert.ok(!d.prof('T1').services.lookup.sources.some((x) => x.uuid === src.uuid));
  assert.deepEqual(log, ['Annuaire créé', 'Annuaire supprimé']);
});

test('contacts : ajout, recherche, modification, suppression, import et export', async () => {
  const { s } = setup();
  const b = (await s.create(GC, 'c1', { name: 'Labos' }, '')).books[0];
  const c = await s.addContact(GC, 'c1', b.uuid, { firstname: 'Jean', lastname: 'Durand', number: '02 41 55 66 77' }, '');
  const imp = await s.importCsv(GC, 'c1', b.uuid, Buffer.from('Nom;Société;Téléphone\nMartin;;0240112233\n;;\nSans numéro;;\n', 'utf8'), '');
  assert.equal(imp.created, 1); assert.equal(imp.ignored, 1, 'les lignes vides sont sautées, celle sans numéro est refusée');
  let l = await s.contacts(GC, 'c1', b.uuid, { search: 'durand' });
  assert.equal(l.filtered, 1); assert.equal(l.items[0].display_name, 'Jean Durand');
  await s.updateContact(GC, 'c1', b.uuid, c.id, { firstname: 'Jean', lastname: 'Durand', number: '0241556678' }, '');
  l = await s.contacts(GC, 'c1', b.uuid, {});
  assert.equal(l.total, 2);
  const csv = await s.exportCsv(GC, 'c1', b.uuid);
  assert.match(csv.body, /Prénom;Nom;Société;Téléphone;Mobile;E-mail/); assert.match(csv.body, /0241556678/);
  await s.removeContact(GC, 'c1', b.uuid, c.id, '');
  assert.equal((await s.contacts(GC, 'c1', b.uuid, {})).total, 1);
});

test('un client ne voit jamais l’annuaire d’un autre', async () => {
  const { s } = setup();
  const b = (await s.create(GC, 'c1', { name: 'Privé' }, '')).books[0];
  assert.equal((await s.list(GC, 'c2')).books.length, 0);
  await assert.rejects(s.contacts(GC, 'c2', b.uuid, {}), (e) => e.getStatus?.() === 404);
  await assert.rejects(s.addContact(GC, 'c2', b.uuid, { lastname: 'X', number: '1' }, ''), (e) => e.getStatus?.() === 404);
});
