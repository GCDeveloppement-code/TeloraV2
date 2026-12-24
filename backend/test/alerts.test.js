// Alertes Discord : envoi, anti-répétition, surveillance. Discord est remplacé par un faux fetch.
require('reflect-metadata');
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
process.env.TELORA_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.APP_ORIGIN = 'https://telora.test';
const D = '../dist/';
const A = require(D + 'alerts/discord.js');
const S = require(D + 'settings/store.js');
const { InfraService } = require(D + 'alerts/infra.service.js');
const { AlertThrottlerGuard } = require(D + 'auth/alert-throttler.guard.js');
const { AuditService } = require(D + 'audit/audit.service.js');
const { AuthService } = require(D + 'auth/auth.service.js');
const { AdminService } = require(D + 'settings/admin.service.js');
const { SyncKeyGuard } = require(D + 'sync/sync-key.guard.js');
const { AccountsService } = require(D + 'accounts/accounts.service.js');
const { fakeAdminDb, fakeWazoGlobal } = require('./fake-admin.js');
const { fakeDb } = require('./fake-db.js');

const hook = (c) => `https://discord.com/api/webhooks/123456789012345678/${c.repeat(68)}`;
const SEC = hook('s'), INF = hook('i');
const GC = { id: 'u-gc', name: 'Quentin', kind: 'GC', partnerId: null };
let out, reply; const real = globalThis.fetch;
globalThis.fetch = async (url, o) => { out.push({ url, ...JSON.parse(o.body) }); return reply(); };
after(() => { globalThis.fetch = real; });
const flush = () => new Promise((r) => setTimeout(r, 5));
beforeEach(() => { out = []; reply = () => new Response(null, { status: 204 }); S.forgetAll(); A.resetAlerts(); S.remember('discord.security', SEC); S.remember('discord.infra', INF); });

test('alertes : seulement chez Discord', () => {
  assert.ok(A.WEBHOOK_RE.test(SEC));
  for (const u of ['https://discord.com.pirate.test/api/webhooks/123456789012345678/' + 'a'.repeat(68), SEC.replace('https', 'http'), SEC + '/../x', SEC + '?wait=1', 'https://10.77.0.10/']) assert.ok(!A.WEBHOOK_RE.test(u), u);
});

test('alertes : sans salon rien ne part, un refus ou une panne de Discord ne casse rien', async () => {
  S.forgetAll(); assert.equal(await A.alert('security', 'X', 'y'), false); assert.equal(out.length, 0);
  S.remember('discord.security', SEC);
  reply = () => new Response('', { status: 404 }); assert.equal(await A.alert('security', 'X', 'y'), false);
  reply = () => { throw new Error('réseau ' + SEC); }; assert.equal(await A.alert('security', 'X', 'y'), false);
});

test('alertes : répétitions et avalanche retenues', async () => {
  await A.alert('security', 'X', 'a', { once: 'k' }); await A.alert('security', 'X', 'a', { once: 'k' }); assert.equal(out.length, 1);
  for (let i = 0; i < 40; i++) await A.alert('security', 'X', String(i));
  assert.equal(out.length, 16); assert.match(out.at(-1).content, /ALERTES EN PAUSE/);
  await A.alert('infra', 'X', 'a'); assert.equal(out.at(-1).url, INF, 'l’autre salon n’est pas touché');
});

test('alertes : trop d’essais de connexion, texte saisi neutralisé', async () => {
  const g = Object.create(AlertThrottlerGuard.prototype); g.getErrorMessage = async () => 'Trop de demandes';
  const ctx = (path, body) => ({ switchToHttp: () => ({ getRequest: () => ({ path, body, ip: '203.0.113.9' }) }) });
  await assert.rejects(g.throwThrottlingException(ctx('/api/auth/login', { email: '@everyone [clic](https://pirate.test)\n**x**' }), { limit: 5 }), (e) => e.getStatus() === 429);
  await assert.rejects(g.throwThrottlingException(ctx('/api/clients', {}), { limit: 300 }), (e) => e.getStatus() === 429); await flush();
  assert.equal(out.length, 1); assert.match(out[0].content, /^\[FORCE BRUTE\] IP 203\.0\.113\.9 .* - telora\.test$/);
  assert.ok(!out[0].content.includes('https://') && !out[0].content.includes('\n') && !out[0].content.includes('](')); assert.deepEqual(out[0].allowed_mentions, { parse: [] });
});

test('alertes : compte bloqué, une seule fois ; un essai raté seul ne dit rien', async () => {
  const db = fakeDb(); db.auditLog = { create: async () => ({}) }; const a = new AuthService(db, new AuditService(db)); const u = db.users[0];
  u.passwordHash = await AuthService.hashPassword('Bonne phrase 42'); u.failedLogins = 0; u.lockedUntil = null;
  for (let i = 0; i < 4; i++) await assert.rejects(a.login('quentin@gc.fr', 'non', '1.2.3.4', '')); await flush(); assert.equal(out.length, 0);
  for (let i = 0; i < 3; i++) await assert.rejects(a.login('quentin@gc.fr', 'non', '1.2.3.4', '')); await flush();
  assert.equal(out.length, 1); assert.equal(out[0].url, SEC); assert.match(out[0].content, /COMPTE BLOQUÉ.*1\.2\.3\.4/); assert.ok(!out[0].content.includes('non |'));
});

test('alertes : compte créé, clé Synapse refusée', async () => {
  const db = fakeDb(); db.auditLog = { create: async () => ({}) };
  await new AccountsService(db, new AuditService(db)).create(GC, { name: 'Léa', email: 'lea@gc.fr', kind: 'GC' }, '1.1.1.1'); await flush();
  assert.match(out[0].content, /\[COMPTES\] Compte créé \| Léa .*par Quentin/);
  S.remember('synapse.key', 'k'.repeat(40)); const g = new SyncKeyGuard();
  const ctx = { switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: 'Bearer secret-essaye' }, ip: '2.2.2.2' }) }) };
  assert.throws(() => g.canActivate(ctx)); assert.throws(() => g.canActivate(ctx)); await flush();
  assert.equal(out.length, 2); assert.match(out[1].content, /LIAISON SYNAPSE.*2\.2\.2\.2/); assert.ok(!out[1].content.includes('secret-essaye'));
});

test('alertes : réglage dans Admin, test, et retrait annoncé dans l’ancien salon', async () => {
  S.forgetAll(); const db = fakeAdminDb(), log = [];
  const x = new AdminService(db, { log: async (e) => { log.push(e); } }, { confirmCode: async () => {} }, fakeWazoGlobal().wazo); const save = (v, c = '123456') => x.save(GC, v, {}, c, '1.2.3.4');
  assert.equal((await x.test(GC, 'discord')).ok, false); await assert.rejects(x.test({ kind: 'PARTNER' }, 'discord'), (e) => e.getStatus() === 403);
  await assert.rejects(save({ 'discord.security': 'https://pirate.test/x' }), /discord\.com/); await assert.rejects(save({ 'discord.security': SEC }, ''), /Code/);
  const r = await save({ 'discord.security': SEC, 'discord.infra': INF }); assert.ok(!JSON.stringify([r, log, [...db.settings.values()]]).includes('webhooks/1234'), 'jamais en clair');
  assert.deepEqual(await x.test(GC, 'discord'), { ok: true, msg: 'Message envoyé : sécurité, infra' }); assert.deepEqual(out.map((m) => m.url), [SEC, INF]);
  reply = () => new Response('', { status: 404 }); const t = await x.test(GC, 'discord'); assert.equal(t.ok, false); assert.match(t.msg, /webhook supprimé/); assert.ok(!t.msg.includes('https'));
  reply = () => new Response(null, { status: 204 }); out = []; await save({ 'discord.security': null }); await flush();
  assert.equal(out.length, 1); assert.equal(out[0].url, SEC); assert.match(out[0].content, /LIAISONS.*Salon sécurité.*Quentin/); assert.equal(A.webhook('security'), undefined);
});

test('alertes : panne de Wazo annoncée au 3e contrôle, une fois, puis retour', async () => {
  let up = true, free = 50; const i = new InfraService({ $queryRaw: async () => 1 }, { get: async () => { if (!up) throw new Error('Wazo injoignable'); return {}; } }); i.diskFree = async () => free;
  const T = Date.now(); let n = 0; const tick = () => i.tick(T + 60_000 * n++);
  await tick(); up = false; await tick(); await tick(); assert.equal(out.length, 0, 'un redémarrage ne prévient pas');
  up = true; await tick(); up = false; await tick(); await tick(); assert.equal(out.length, 0);
  reply = () => new Response('', { status: 500 }); await tick(); assert.equal(out.length, 1);
  reply = () => new Response(null, { status: 204 }); await tick(); await tick(); await tick(); assert.equal(out.length, 2, 'réessaie si Discord n’a pas reçu, puis se tait');
  assert.match(out[1].content, /Wazo ne répond plus : Wazo injoignable/);
  up = true; await tick(); await tick(); assert.equal(out.length, 3); assert.match(out[2].content, /répond de nouveau \(coupure de 6 min\)/);
  free = 12; await tick(); await tick(); free = 16; await tick(); assert.equal(out.length, 4); assert.match(out[3].content, /12 % libre/); free = 40; await tick(); assert.equal(out.length, 5);
  assert.ok(out.every((m) => m.url === INF));
});

test('alertes : sans salon infra, aucune surveillance', async () => {
  S.forget('discord.infra'); let n = 0; const i = new InfraService({ $queryRaw: async () => n++ }, { get: async () => n++ }); await i.tick(); assert.equal(n, 0);
});
