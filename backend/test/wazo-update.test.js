// Page Admin > Mise à jour Wazo. Lancer après `npm run build`.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = '../dist/settings/';
const { bullets, newer, readReleases } = require(D + 'wazo-releases.js');
const { period, WazoUpdateService } = require(D + 'wazo-update.service.js');
const { fakeAdminDb, fakeWazoGlobal, fakeReleases, noteFile } = require('./fake-admin.js');
const GC = { id: 'u', name: 'Quentin', kind: 'GC' }, PART = { id: 'p', name: 'P', kind: 'PARTNER' };
function make(version) {
  const db = fakeAdminDb(), s = new WazoUpdateService(db, fakeWazoGlobal({ version }).wazo); let n = 0;
  s.fetchReleases = () => { n++; return fakeReleases(); };
  return { db, s, count: () => n };
}

test('mise à jour Wazo : notes de version lues dans l’ordre, en texte simple', async () => {
  const r = await fakeReleases();
  assert.deepEqual(r.map((x) => x.v), ['26.12', '26.11', '26.10']);
  assert.equal(r[0].date, '2026-12-14'); assert.equal(r[0].before.length, 2);
  assert.deepEqual(r[0].parts.map((p) => [p.l, p.items.length]), [['Sécurité', 3], ['Corrections', 3], ['Performances', 4]]);
  assert.deepEqual(r[0].before.map((n) => n.k), ['Webhooks et extensions', 'Annuaires']);
  assert.deepEqual(r[0].parts[1].items.map((n) => n.k), ['Enregistrement', 'Enregistrement', 'Appels']);
  assert.ok([r[0].before, ...r[0].parts.map((p) => p.items)].flat().every((n) => n.fr), '26.12 entièrement traduite');
  assert.ok(!r[1].parts[0].items[0].fr, 'sans traduction, le texte de Wazo reste');
  assert.ok(!/[`*]|\]\(/.test(JSON.stringify(r.map((x) => [x.before, x.parts]))), 'plus de Markdown');
  assert.deepEqual(bullets('- **a**: voir [ici](/x)\n  suite `b`\n\nparagraphe\n- c'), [{ k: 'Serveur', t: 'voir ici suite b' }, { k: '', t: 'c' }]);
});

test('mise à jour Wazo : une version pas encore annoncée n’est pas proposée', async () => {
  const r = await readReleases(noteFile, new Date('2026-12-01T10:00:00Z')); assert.equal(r[0].v, '26.11');
  await assert.rejects(readReleases(async () => null), /illisibles/);
  assert.ok(newer('26.01', '25.17')); assert.ok(!newer('26.11', '26.11'));
});

test('mise à jour Wazo : le 2 du mois à 9 h, heure de Paris', () => {
  assert.equal(period(new Date('2027-01-02T07:59:00Z')), '2026-12'); assert.equal(period(new Date('2027-01-02T08:00:00Z')), '2027-01');
  assert.equal(period(new Date('2027-07-02T06:59:00Z')), '2027-06'); assert.equal(period(new Date('2027-07-02T07:00:00Z')), '2027-07', 'heure d’été');
  assert.equal(period(new Date('2027-01-01T12:00:00Z')), '2026-12', 'passage d’année');
});

test('mise à jour Wazo : un contrôle par mois, rattrapé après un échec', async () => {
  const x = make('26.11'); const t = (s) => x.s.tick(new Date(s));
  assert.equal(await t('2026-12-23T10:00:00Z'), true, 'premier contrôle dès l’installation');
  assert.equal(await t('2027-01-02T07:59:00Z'), false); assert.equal(await t('2027-01-02T08:00:00Z'), true); assert.equal(await t('2027-01-02T08:01:00Z'), false);
  assert.equal(x.count(), 2);
  const good = x.s.fetchReleases; x.s.fetchReleases = async () => { throw new Error('Site de Wazo injoignable'); };
  await assert.rejects(t('2027-02-02T08:00:00Z')); assert.equal(await t('2027-02-02T08:30:00Z'), false, 'pas de rafale');
  const v = await x.s.view(GC); assert.equal(v.error, 'Site de Wazo injoignable'); assert.equal(v.latest, '26.12', 'les notes déjà lues restent');
  x.s.fetchReleases = good; assert.equal(await t('2027-02-02T09:01:00Z'), true); assert.equal((await x.s.view(GC)).error, null);
});

test('mise à jour Wazo : état selon la version installée', async () => {
  const see = async (v) => { const x = make(v); await x.s.checkNow(GC); const r = await x.s.view(GC); return [r.state, r.todo, r.partial]; };
  assert.deepEqual(await see('26.11'), ['retard', ['26.12'], false]);
  assert.deepEqual(await see('26.12'), ['ajour', [], false]);
  assert.deepEqual(await see('26.01'), ['retard', ['26.12', '26.11', '26.10'], true]);
  const x = make('26.11'); assert.equal((await x.s.view(GC)).state, 'inconnu');
  await x.s.checkNow(GC); x.s.wazo = { get: async () => { throw new Error('x'); } }; assert.equal((await x.s.view(GC)).state, 'version');
});

test('mise à jour Wazo : un partenaire n’y a pas accès', async () => {
  const x = make('26.11'); const no = (e) => e.getStatus() === 403;
  await assert.rejects(x.s.view(PART), no); await assert.rejects(x.s.checkNow(PART), no); assert.equal(x.count(), 0);
});
