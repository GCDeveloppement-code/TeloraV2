// Espace client : accès (lien, mot de passe, double authentification), cloisonnement,
// permissions, horaires affichés, fermetures prévues et renvois. Lancer après `npm run build`.
process.env.TZ = 'Europe/Paris';
process.env.TELORA_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.APP_ORIGIN = 'https://telora.test';
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { authenticator } = require('otplib');
const { PortalAccessService } = require('../dist/portal/portal-access.service.js');
const { PortalService } = require('../dist/portal/portal.service.js');
const { PortalCallsService } = require('../dist/portal/portal-calls.service.js');
const { PortalGuard } = require('../dist/portal/portal.guard.js');
const { openState, today } = require('../dist/portal/open-state.js');
const { ALL_PERMS, readPerms } = require('../dist/portal/portal.types.js');
const { assertInScope, scopeWhere } = require('../dist/common/scope.js');
const { ForwardsService } = require('../dist/ops/forwards.service.js');
const { OpsService } = require('../dist/ops/ops.service.js');
const { createWazo, T } = require('./fake-wazo.js');
const { fakePortal } = require('./fake-portal.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC', partnerId: null }, PART = { id: 'p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };
const partner = { id: 'p1', name: 'VIP Telecom', color: '#3563C9' };
const A = { id: 'cA', name: 'Arcades', partnerId: 'p1', wazoTenantUuid: T, partner, meta: null }, B = { id: 'cB', name: 'Autre client', partnerId: 'p1', wazoTenantUuid: 'autre', partner, meta: null };
const WEEK = { id: 'h1', name: 'Bureaux', days: [0, 1, 2, 3, 4, 5, 6].map((d) => (d < 5 ? [[9, 12.5], [14, 17.5]] : [])), hol: ['25/12', '01/01'], exc: [], wz: [] };
const PWD = 'un long mot de passe';

function setup() {
  const published = { hor: [WEEK], plan: { hor: 'h1' }, vm: [{ id: 'v1', name: 'Accueil', kind: 'perso' }, { id: 'v7', name: 'Accueil', kind: 'grp' }, { id: 'v8', name: 'Générale', kind: 'grp' }] };
  const { db, cfg } = fakePortal({ clients: [A, B], published }), W = createWazo(), logs = [];
  const audit = { log: async (e) => logs.push(e) };
  const clients = { get: async (u, id) => { const c = [A, B].find((x) => x.id === id); assertInScope(u, c ?? null); return c; }, postes: async () => W.postes() };
  const access = new PortalAccessService(db, audit, clients);
  const prisma = { client: { update: async () => ({}) } };
  const portal = new PortalService(db, audit, cfg, new ForwardsService(prisma, W.wazo, audit, clients), new OpsService(prisma, W.wazo, audit, clients), new PortalCallsService(W.wazo));
  return { db, cfg, W, logs, access, portal };
}
const tokenOf = (v) => v.access.url.split('#')[1];
const status = (code) => (e) => { assert.equal(e.getStatus(), code, e.message); return true; };
// Première visite complète : mot de passe, QR code, premier code.
async function enter(x, id = 'cA') {
  const token = tokenOf(await x.access.create(GC, id, ''));
  const pre = await x.access.session((await x.access.choose(token, PWD, '')).session, '', true);
  const { secret } = await x.access.setupTotp(pre);
  const cookie = await x.access.verifyTotp(pre, authenticator.generate(secret));
  return { token, secret, cookie, p: await x.access.session(cookie, '1.2.3.4') };
}

test('première visite : mot de passe choisi une seule fois, puis double authentification', async () => {
  const x = setup(), v = await x.access.create(GC, 'cA', '');
  const token = tokenOf(v);
  assert.match(v.access.url, /^https:\/\/telora\.test\/espace#[A-Za-z0-9_-]{43}$/);
  assert.equal(v.access.ready, false);
  const seen = await x.access.check(token);
  assert.deepEqual(seen, { partner: { name: 'VIP Telecom', color: '#3563C9' }, first: true, connected: false });
  assert.ok(!JSON.stringify(seen).includes('Arcades'), 'le lien seul ne dit pas de quel client il s’agit');
  await assert.rejects(x.access.login(token, PWD, ''), status(401));
  const { session } = await x.access.choose(token, PWD, '');
  await assert.rejects(x.access.choose(token, 'mot de passe d’un autre', ''), status(404));
  assert.equal(await x.access.session(session, ''), null, 'sans le code, la session n’ouvre rien');
  const pre = await x.access.session(session, '', true), { secret } = await x.access.setupTotp(pre);
  await assert.rejects(x.access.verifyTotp(pre, '000000'), status(400));
  const code = authenticator.generate(secret), cookie = await x.access.verifyTotp(pre, code);
  assert.equal((await x.access.session(cookie, '')).client.id, 'cA');
  assert.equal(await x.access.session(session, '', true), null, 'le cookie d’avant le code ne vaut plus rien');
  assert.equal((await x.access.check(token, cookie)).connected, true);
  await assert.rejects(x.access.setupTotp(pre), status(409));
  const l = await x.access.login(token, PWD, ''); assert.equal(l.next, 'code');
  await assert.rejects(x.access.verifyTotp(await x.access.session(l.session, '', true), code), status(400), 'un code ne sert pas deux fois');
  const row = JSON.stringify(x.db.T.clientAccess[0]);
  for (const s of [token, PWD, secret]) assert.ok(!row.includes(s), 'rien en clair dans la base');
  assert.ok(!JSON.stringify(x.logs).includes(token) && !JSON.stringify(x.logs).includes(PWD));
});

test('lien jamais utilisé : il expire', async () => {
  const x = setup(), token = tokenOf(await x.access.create(GC, 'cA', ''));
  x.db.T.clientAccess[0].setupExpiresAt = new Date(Date.now() - 1000);
  await assert.rejects(x.access.check(token), status(404));
  await assert.rejects(x.access.choose(token, PWD, ''), status(404));
});

test('essais répétés : blocage, durée doublée, alerte, bon mot de passe refusé pendant le blocage', async () => {
  const x = setup(), { token } = await enter(x), row = x.db.T.clientAccess[0], min = () => Math.round((row.lockedUntil - Date.now()) / 60000);
  await Promise.all(Array.from({ length: 7 }, () => assert.rejects(x.access.login(token, 'faux', ''), status(401))));
  assert.equal(min(), 15); assert.equal(x.logs.filter((l) => l.alert === 'ESPACE CLIENT BLOQUÉ').length >= 1, true);
  await assert.rejects(x.access.login(token, PWD, ''), status(401));
  row.lockedUntil = new Date(Date.now() - 1);
  for (let i = 0; i < 5; i++) await assert.rejects(x.access.login(token, 'faux', ''), status(401));
  assert.equal(min(), 30);
});

test('lien refait pendant une connexion : l’ancienne connexion n’aboutit pas', async () => {
  const x = setup(), { token } = await enter(x), T = x.db.T, wait = x.access.login(token, PWD, '');
  T.clientAccess[0].tokenHash = 'nouveau'; T.clientAccessSession = [];
  await assert.rejects(wait, status(401)); assert.equal(T.clientAccessSession.length, 0);
});

test('connaître le mot de passe ne donne pas des essais de code illimités', async () => {
  const x = setup(), { token } = await enter(x); let n = 0;
  for (; n < 30; n++) {
    const l = await x.access.login(token, PWD, '').catch(() => null); if (!l) break;
    const pre = await x.access.session(l.session, '', true);
    await x.access.verifyTotp(pre, '000000').catch(() => null);
  }
  assert.equal(n, 5);
});

test('lien inconnu, accès coupé, nouveau lien', async () => {
  const x = setup(), { token, cookie } = await enter(x);
  await assert.rejects(x.access.login('x'.repeat(43), PWD, ''), status(401));
  await x.access.save(GC, 'cA', { enabled: false }, '');
  assert.equal(await x.access.session(cookie, ''), null);
  await assert.rejects(x.access.login(token, PWD, ''), status(401));
  await x.access.save(GC, 'cA', { enabled: true }, '');
  assert.equal(await x.access.session(cookie, ''), null, 'réactiver ne rouvre pas les anciennes sessions');
  const l = await x.access.login(token, PWD, ''), v = await x.access.renew(GC, 'cA', '');
  assert.equal(await x.access.session(l.session, '', true), null);
  await assert.rejects(x.access.check(token), status(404));
  assert.equal((await x.access.check(tokenOf(v))).first, true, 'le nouveau lien repart de zéro');
});

test('gestion réservée à GC', async () => {
  const x = setup(); await enter(x); const client = (await x.access.session('', '')) ?? { kind: 'CLIENT', clientId: 'cA' };
  for (const u of [PART, client]) for (const f of [() => x.access.view(u, 'cA'), () => x.access.create(u, 'cB', ''), () => x.access.save(u, 'cA', {}, ''), () => x.access.renew(u, 'cA', ''), () => x.access.removeClosure(u, 'cA', 'z', '')])
    await assert.rejects(f(), status(403));
});

test('cloisonnement : un client ne voit que lui', async () => {
  const x = setup(), a = await enter(x);
  assert.throws(() => assertInScope(a.p.user, B), status(404)); assert.doesNotThrow(() => assertInScope(a.p.user, A));
  assert.deepEqual(scopeWhere(a.p.user), { id: 'cA' });
  await x.db.plannedClosure.create({ data: { clientId: 'cB', label: 'Secret', fromDay: '2099-01-01', toDay: '2099-01-02', createdBy: 'B' } });
  const h = await x.portal.home(a.p);
  assert.ok(!JSON.stringify(h).includes('Secret'));
  await assert.rejects(x.portal.removeClosure(a.p, x.db.T.plannedClosure[0].id), status(404));
  assert.equal(x.db.T.plannedClosure.length, 1);
  assert.ok(x.cfg.calls.filter((c) => c[0] === 'get').every((c) => c[1] === 'cA' && c[2] === 'cA'));
  // Le cookie de Telora n'ouvre pas l'espace client.
  const guard = new PortalGuard(x.access, { get: () => false }), ctx = (cookies) => ({ getHandler: () => null, switchToHttp: () => ({ getRequest: () => ({ cookies, ip: '' }) }) });
  await assert.rejects(guard.canActivate(ctx({ '__Host-telora': a.cookie })), status(401));
  assert.equal(await guard.canActivate(ctx({ '__Host-telora-espace': a.cookie })), true);
});

test('permissions : chacune ferme ses actions, tout de suite', async () => {
  const x = setup(), a = await enter(x), P = x.portal, off = (k) => ({ ...a.p, perms: { ...ALL_PERMS, [k]: false } });
  for (const [k, f] of [['open', (p) => P.close(p)], ['open', (p) => P.reopen(p)], ['hours', (p) => P.hours(p)], ['hours', (p) => P.setHours(p, [], [])], ['exc', (p) => P.addClosure(p, {})], ['exc', (p) => P.removeClosure(p, 'z')], ['fwd', (p) => P.forwards(p)], ['fwd', (p) => P.setForward(p, 'z', {})], ['vm', (p) => P.messages(p)], ['vm', (p) => P.recording(p, 8, 'm1')], ['vm', (p) => P.deleteMessage(p, 8, 'm1')], ['miss', (p) => P.missed(p)], ['stats', (p) => P.stats(p, '7d')], ['stats', (p) => P.live(p)], ['log', (p) => P.calls(p, '7d', {}, 0)], ['log', (p) => P.exportCalls(p, '7d', {})]])
    await assert.rejects((async () => f(off(k)))(), status(403), k);
  await x.access.save(GC, 'cA', { perms: { ...ALL_PERMS, vm: false } }, '');
  assert.equal((await x.access.session(a.cookie, '')).perms.vm, false);
});

test('horaires : ouvert ou fermé, et la suite', () => {
  const at = (s) => new Date(s), S = (s, c = null, h = WEEK) => openState(h, c, at(s));
  assert.deepEqual(S('2026-12-21T10:00:00+01:00'), { open: true, byClosure: false, line: 'Jusqu’à 12 h 30', ifClosed: 'Réouverture demain à 9 h' });
  assert.equal(S('2026-12-21T13:00:00+01:00').line, 'Réouverture à 14 h');
  assert.equal(S('2026-12-24T18:00:00+01:00').line, 'Réouverture lundi 28 décembre à 9 h', 'Noël et le week-end sont sautés');
  assert.equal(S('2026-12-24T15:00:00+01:00').ifClosed, 'Réouverture lundi 28 décembre à 9 h');
  assert.equal(S('2026-07-06T10:00:00+02:00').line, 'Jusqu’à 12 h 30', 'heure d’été');
  assert.equal(S('2026-12-21T10:00:00+01:00', { until: at('2027-01-03T23:59:00+01:00') }).line, 'Réouverture lundi 4 janvier à 9 h');
  assert.equal(S('2026-12-21T10:00:00+01:00', { until: null }).line, 'Jusqu’à votre réouverture');
  assert.equal(S('2026-12-24T14:30:00+01:00', null, { ...WEEK, wz: [{ open: false, from: '16:00', to: '23:59', wd: [1, 2, 3, 4, 5, 6, 7], md: [24], m: [12] }] }).line, 'Jusqu’à 16 h');
  assert.equal(S('2026-12-21T10:00:00+01:00', null, { ...WEEK, days: Array(7).fill([[0, 24]]), hol: [] }).line, 'À toute heure');
  assert.equal(S('2026-12-21T10:00:00+01:00', null, { ...WEEK, days: Array(7).fill([]) }).line, 'Aucune réouverture prévue');
  assert.equal(S('2026-12-31T18:00:00+01:00', null, { ...WEEK, hol: [] }).line, 'Réouverture demain à 9 h');
  assert.equal(S('2026-05-29T18:00:00+02:00').line, 'Réouverture lundi 1er juin à 9 h');
});

test('fermer et rouvrir : aucun texte interne ne sort', async () => {
  const x = setup(), { p } = await enter(x);
  const h = await x.portal.close(p); assert.equal(h.state.byClosure, true);
  assert.deepEqual(x.cfg.calls.find((c) => c[0] === 'close'), ['close', 'Arcades (espace client)', 'cA', 'dem']);
  await assert.rejects(x.portal.close(p), (e) => status(409)(e) && !/déjà fermé/.test(e.message));
  assert.equal((await x.portal.reopen(p)).state.byClosure, false);
  x.cfg.boxes[8] = undefined;
  await assert.rejects(x.portal.messages(p), (e) => status(502)(e) && !/Wazo|calld/.test(e.message));
});

test('heures d’ouverture : contrôles, enregistrement, accès créés avant', async () => {
  const x = setup(), { p } = await enter(x), h = await x.portal.hours(p), was = h.days;
  assert.deepEqual([was[0], was[6], h.hol, h.more], [[[540, 750], [840, 1050]], [], ['25/12', '01/01'], false]);
  const week = (d) => [d, ...was.slice(1)], bad = (days, re) => assert.rejects(x.portal.setHours(p, days, was), (e) => status(400)(e) && re.test(e.message));
  await bad(Array(7).fill([]), /au moins un jour/); await bad(week([[600, 600]]), /Lundi : la fermeture/); await bad(week([[540, 720], [700, 900]]), /Lundi : deux plages/);
  await bad(week([[0, 1], [2, 3], [4, 5], [6, 7], [8, 9]]), /4 plages/);
  assert.equal(x.cfg.calls.filter((c) => c[0] === 'week').length, 0, 'rien n’est envoyé si la semaine ne va pas');
  const r = await x.portal.setHours(p, week([[840, 1439], [480, 720]]), was);
  assert.deepEqual(r.hours.days[0], [[480, 720], [840, 1440]], 'plages rangées, 23 h 59 vaut minuit');
  assert.ok(r.home.state && !r.home.state.error);
  assert.deepEqual([readPerms({ open: true, exc: true }).hours, readPerms({ open: true, exc: false }).hours, readPerms({ open: true, exc: true, hours: false }).hours], [true, false, false]);
});

test('fermetures prévues : contrôles, départ automatique, une seule fois', async () => {
  const x = setup(), { p } = await enter(x), day = (n) => { const d = new Date(Date.now() + n * 86400000); return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }); };
  const bad = (b, re) => assert.rejects(x.portal.addClosure(p, { label: 'Congés', ...b }), (e) => status(400)(e) && re.test(e.message));
  await bad({ from: day(-1), to: day(1) }, /déjà passé/); await bad({ from: day(3), to: day(2) }, /avant le premier/); await bad({ from: day(1), to: day(70) }, /60 jours/);
  await bad({ from: day(500), to: day(501) }, /un an/); await bad({ from: '2027-02-30', to: '2027-02-30' }, /n’existe pas/); await bad({ from: day(1), to: day(1), label: '  ' }, /motif/);
  await x.portal.addClosure(p, { label: 'Congés', from: day(2), to: day(4) });
  await bad({ from: day(4), to: day(6) }, /déjà prévue/);
  assert.equal(x.cfg.calls.filter((c) => c[0] === 'close').length, 0, 'rien n’est posé avant le jour');
  await x.portal.startPlanned(); assert.equal(x.cfg.calls.filter((c) => c[0] === 'close').length, 0);
  x.db.T.plannedClosure[0].fromDay = today();
  await x.portal.startPlanned(); await x.portal.startPlanned();
  assert.deepEqual(x.cfg.calls.filter((c) => c[0] === 'close').map((c) => c[3]), [`at:${day(4)}T23:59`]);
  assert.equal((await x.portal.home(p)).closures[0].now, true);
  await x.portal.reopen(p); await x.portal.startPlanned();
  assert.equal(x.cfg.calls.filter((c) => c[0] === 'close').length, 1, 'une fermeture rouverte ne revient pas');
  assert.deepEqual((await x.portal.home(p)).closures, []);
  // Commencée puis supprimée : le client rouvre.
  const h = await x.portal.addClosure(p, { label: 'Inventaire', from: day(0), to: day(0) }); assert.equal(h.state.byClosure, true);
  const g = await x.portal.removeClosure(p, h.closures[0].id); assert.equal(g.state.byClosure, false); assert.deepEqual(g.closures, []);
});

test('renvois : numéros français ou internes seulement, le réglage de GC reste', async () => {
  const x = setup(), { p } = await enter(x), id = (n) => `0000000${n}-aaaa-4aaa-8aaa-00000000000${n}`, of = (b, n) => b.people.find((q) => q.uuid === id(n));
  const b = await x.portal.forwards(p);
  assert.deepEqual(Object.keys(b.people[0]).sort(), ['ext', 'mode', 'name', 'number', 'to', 'uuid']);
  assert.equal(of(b, 3).mode, 'dnd'); assert.equal(of(b, 4).mode, 'fwd');
  for (const number of ['0899123456', '+442079460958', '0033612', '15', '112', '3949', '102', '', undefined, '0810123456', '+88212345678'])
    await assert.rejects(x.portal.setForward(p, id(2), { mode: 'fwd', number }), status(400), String(number));
  assert.equal(of(await x.portal.setForward(p, id(3), { mode: 'fwd', number: '06 39 98 00 00' }), 3).to, '06 39 98 00 00');
  assert.equal(x.W.dnd()[id(3)], false);
  assert.equal(of(await x.portal.setForward(p, id(2), { mode: 'fwd', number: '101' }), 2).to, 'Accueil');
  assert.equal(of(await x.portal.setForward(p, id(4), { mode: 'dnd' }), 4).mode, 'dnd'); assert.equal(x.W.fwd()[id(4)].unconditional.enabled, false);
  await x.portal.setForward(p, id(5), { mode: 'dnd' }); await x.portal.setForward(p, id(5), { mode: 'ok' });
  assert.equal(x.W.fwd()[id(5)].busy.enabled, true, 'le renvoi sur occupation réglé par GC reste');
  await assert.rejects(x.portal.setForward(p, '99999999-aaaa-4aaa-8aaa-000000000009', { mode: 'dnd' }), status(404));
});

test('messages : boîtes partagées seulement ; appels manqués', async () => {
  const x = setup(), { p } = await enter(x);
  assert.deepEqual((await x.portal.messages(p)).boxes.map((b) => b.name), ['Accueil', 'Générale']);
  await assert.rejects(x.portal.recording(p, 1, 'm1'), status(404)); await assert.rejects(x.portal.recording(p, 7, 'm1'), status(404)); await assert.rejects(x.portal.recording(p, 99, 'm1'), status(404));
  await x.portal.recording(p, 8, 'm1'); assert.deepEqual(x.cfg.calls.at(-1), ['play', 8, '1', 'm1']);
  assert.equal((await x.portal.deleteMessage(p, 8, 'm1')).boxes[1].messages.length, 1);
  assert.deepEqual((await x.portal.missed(p)).calls.map((c) => [c.num, c.times, c.voicemail]), [['0611223344', 1, false]]);
});

// Le plus petit PNG possible : signature, IHDR (largeur, hauteur), le reste ne compte pas ici.
const png = (w, h, more = 0) => { const b = Buffer.alloc(60 + more); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b.toString('base64'); };

test('apparence : gardée avec l’accès, propre à chaque client, tracée une seule fois', async () => {
  const x = setup(), a = await enter(x), b = await enter(x, 'cB'), re = () => x.access.session(a.cookie, '');
  assert.deepEqual((await x.portal.home(a.p)).look, { skin: 'braise', ico: 'pastilles', name: '', home: ['tiles', 'more', 'chart', 'heat', 'back'], logo: null });
  await x.portal.setLook(a.p, { skin: 'ocean', ico: 'lucide', name: '  Les \u0000 Arcades\n', home: ['back', 'tiles'] });
  const { look } = await x.portal.home(await re());
  assert.deepEqual(look, { skin: 'ocean', ico: 'lucide', name: 'Les Arcades', home: ['back', 'tiles'], logo: null });
  assert.equal((await x.portal.home(b.p)).look.skin, 'braise', 'l’autre client garde la sienne');
  const n = () => x.logs.filter((l) => l.action.startsWith('Apparence')).length;
  assert.equal(n(), 1);
  await x.portal.setLook(await re(), look); assert.equal(n(), 1, 'rien n’a changé : rien au journal');
});

test('logo : PNG de taille raisonnable seulement, invisible des autres clients', async () => {
  const x = setup(), a = await enter(x), b = await enter(x, 'cB'), re = () => x.access.session(a.cookie, '');
  for (const bad of ['', 'pas une image', Buffer.from('<svg onload="alert(1)"/>'.repeat(5)).toString('base64'), png(5000, 20), png(0, 10), png(20, 20, 210 * 1024)]) assert.throws(() => x.portal.setLogo(a.p, bad), status(400));
  await x.portal.setLogo(a.p, png(200, 80));
  assert.match((await re()).look.logo, /^[0-9a-f]{16}$/);
  assert.equal((await x.portal.logo(await re())).readUInt32BE(16), 200);
  await assert.rejects(x.portal.logo(b.p), status(404));
  await x.portal.setLogo(await re(), png(100, 50)); assert.equal(x.db.T.portalLogo.length, 1, 'l’ancien logo est remplacé');
  await x.portal.setLook(await re(), { skin: 'lagon', ico: 'relief', name: '', home: [] });
  assert.ok((await re()).look.logo, 'changer les couleurs garde le logo');
  const old = await re(); // deux envois partis ensemble, avec le même état de départ
  await x.portal.setLook(old, { ...old.look, name: 'Ensemble' }); await x.portal.setLogo(old, png(30, 30));
  assert.equal((await re()).look.name, 'Ensemble', 'le logo n’efface pas le nom');
  await x.portal.resetLook(await re());
  assert.equal(x.db.T.portalLogo.length, 0); assert.equal((await re()).look.skin, 'braise');
});

test('personnalisation coupée : apparence d’origine, aucun changement possible', async () => {
  const x = setup(), a = await enter(x), re = () => x.access.session(a.cookie, '');
  await x.portal.setLook(a.p, { skin: 'ocean', ico: 'lucide', name: 'Nous', home: ['tiles'] });
  await x.portal.setLogo(await re(), png(200, 80));
  await x.access.save(GC, 'cA', { perms: { ...ALL_PERMS, look: false } }, '');
  const p = await re();
  assert.equal((await x.portal.home(p)).look.skin, 'braise');
  await assert.rejects(x.portal.logo(p), status(404));
  for (const f of [() => x.portal.setLook(p, p.look), () => x.portal.resetLook(p), () => x.portal.setLogo(p, png(9, 9)), () => x.portal.setLogo(p, null)]) assert.throws(f, status(403));
  await x.access.save(GC, 'cA', { perms: ALL_PERMS }, '');
  assert.equal((await x.portal.home(await re())).look.name, 'Nous', 'rendue, elle retrouve ses choix');
});

test('apparence : une valeur retirée depuis revient à celle d’origine', () => {
  const { readLook, LOOK0 } = require('../dist/portal/look.js');
  assert.deepEqual(readLook(null), LOOK0);
  assert.deepEqual(readLook({ skin: 'disparu', ico: 3, name: {}, home: ['chart', 'x', 'chart'], logo: 1 }), { ...LOOK0, home: ['chart'] });
});
