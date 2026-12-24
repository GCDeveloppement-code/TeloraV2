// Comptes et invitations, avec une base en mémoire. Lancer après `npm run build`.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { AccountsService } = require('../dist/accounts/accounts.service.js');
const { AuthService } = require('../dist/auth/auth.service.js');

process.env.APP_ORIGIN = 'https://telora.test';
const GC = { id: 'u-gc', name: 'Quentin', kind: 'GC', partnerId: null };
const PART = { id: 'u-p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };

const { fakeDb } = require('./fake-db.js');
const tokenOf = (link) => link.split('#')[1];

test('seules les équipes GC gèrent les comptes', async () => {
  const s = new AccountsService(fakeDb(), { log: async () => {} });
  await assert.rejects(s.list(PART), (e) => e.getStatus() === 403);
  await assert.rejects(s.create(PART, { name: 'X', email: 'x@x.fr', kind: 'GC' }, ''), (e) => e.getStatus() === 403);
});

test('créer un compte partenaire puis accepter l’invitation', async () => {
  const db = fakeDb(); const log = [];
  const acc = new AccountsService(db, { log: async (e) => log.push(e.action) });
  const auth = new AuthService(db, { log: async (e) => log.push(e.action) });
  await assert.rejects(acc.create(GC, { name: 'Léa', email: 'lea@vip.fr', kind: 'PARTNER' }, ''), /partenaire/);
  const r = await acc.create(GC, { name: 'Léa Martin', email: ' Lea@VIP.fr ', kind: 'PARTNER', partnerId: 'p1' }, '');
  assert.match(r.link, /^https:\/\/telora\.test\/invitation#[A-Za-z0-9_-]{43}$/);
  const u = db.users.find((x) => x.email === 'lea@vip.fr');
  assert.equal(u.partnerId, 'p1');
  assert.notEqual(u.inviteHash, tokenOf(r.link), 'seule l’empreinte du lien est gardée');
  await assert.rejects(acc.create(GC, { name: 'Bis', email: 'lea@vip.fr', kind: 'GC' }, ''), (e) => e.getStatus() === 409);

  assert.deepEqual(await auth.checkInvitation(tokenOf(r.link)), { name: 'Léa Martin', email: 'lea@vip.fr' });
  await assert.rejects(auth.acceptInvitation(tokenOf(r.link), 'lea-motdepasse-123', '', ''), /adresse/);
  const ok = await auth.acceptInvitation(tokenOf(r.link), 'Un mot de passe solide 42', '', '');
  assert.equal(ok.next, 'setup');
  assert.equal(u.inviteHash, null);
  await assert.rejects(auth.acceptInvitation(tokenOf(r.link), 'Un mot de passe solide 42', '', ''), (e) => e.getStatus() === 404, 'le lien ne sert qu’une fois');
  const login = await auth.login('lea@vip.fr', 'Un mot de passe solide 42', '', '');
  assert.equal(login.next, 'setup', 'la double authentification reste obligatoire');
  assert.deepEqual(log.slice(0, 2), ['Compte créé', 'Invitation acceptée, mot de passe choisi']);
});

test('lien expiré, nouveau lien et désactivation', async () => {
  const db = fakeDb();
  const acc = new AccountsService(db, { log: async () => {} });
  const auth = new AuthService(db, { log: async () => {} });
  const r = await acc.create(GC, { name: 'Dylan', email: 'dylan@gc.fr', kind: 'GC' }, '');
  const u = db.users.find((x) => x.email === 'dylan@gc.fr');
  u.inviteExpiresAt = new Date(Date.now() - 1000);
  await assert.rejects(auth.checkInvitation(tokenOf(r.link)), (e) => e.getStatus() === 404);
  u.totpEnabled = true; db.sessions.push({ id: 'sd', userId: u.id, revokedAt: null });
  const r2 = await acc.relink(GC, u.id, '');
  assert.equal(u.totpEnabled, false, 'le nouveau lien réinitialise la double authentification');
  assert.ok(db.sessions.find((s) => s.id === 'sd').revokedAt, 'et déconnecte partout');
  assert.ok(await auth.checkInvitation(tokenOf(r2.link)));
  await assert.rejects(acc.setActive(GC, GC.id, false, ''), /propre compte/);
  await acc.setActive(GC, u.id, false, '');
  assert.equal(u.active, false);
  await assert.rejects(auth.checkInvitation(tokenOf(r2.link)), (e) => e.getStatus() === 404, 'un compte désactivé ne peut plus utiliser son lien');
});

test('affichage : chacun le sien, listes fermées', async () => {
  const { DisplayDto } = require('../dist/auth/dto.js');
  const { plainToInstance } = require('class-transformer'); const { validate } = require('class-validator');
  const ok = { skin: 'contraste', ico: 'lucide', mode: 'auto', txt: 125, font: 'lisible', hc: true, air: false, under: true, calm: true, grand: false, noico: false };
  const errs = (v) => validate(plainToInstance(DisplayDto, v), { whitelist: true, forbidNonWhitelisted: true }).then((e) => e.map((x) => x.property));
  assert.deepEqual(await errs(ok), []);
  // Les designs proposés à l'écran sont exactement ceux que le serveur accepte.
  const ts = require('fs').readFileSync(require('path').join(__dirname, '../../frontend/lib/display.ts'), 'utf8');
  const skins = [...ts.slice(ts.indexOf('SKINS ='), ts.indexOf('as const')).matchAll(/\['(\w+)',/g)].map((m) => m[1]);
  assert.equal(skins.length, 12); for (const skin of skins) assert.deepEqual(await errs({ ...ok, skin }), [], skin);
  assert.deepEqual(await errs({ ...ok, skin: '<script>' }), ['skin']); assert.deepEqual(await errs({ ...ok, txt: 400 }), ['txt']);
  assert.deepEqual(await errs({ ...ok, kind: 'GC' }), ['kind']);
  const db = require('./fake-db.js').fakeDb(); const { AuthService } = require('../dist/auth/auth.service.js');
  const s = new AuthService(db, { log: async () => {} });
  assert.deepEqual(await s.setDisplay({ id: 'u-gc' }, { ...ok, kind: 'PARTNER' }), ok);
  assert.deepEqual(db.users[0].display, ok); assert.equal(db.users[0].kind, 'GC');
});
