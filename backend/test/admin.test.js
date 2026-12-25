// Page Admin : réglages généraux, codes de service et serveur. Lancer après `npm run build`.
require('reflect-metadata');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
process.env.TELORA_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');
for (const k of ['TELORA_NTP_SERVER', 'TELORA_CLOCK_NIGHTLY', 'SYNAPSE_CLIENT_URL', 'SYNAPSE_SYNC_KEY', 'RPS_DOMAINE', 'RPS_AccessKey_ID', 'RPS_AccessKey_Secret']) delete process.env[k];
const D = '../dist/';
const { AdminService } = require(D + 'settings/admin.service.js');
const { WazoAdminService } = require(D + 'settings/wazo-admin.service.js');
const { SETTINGS, checkNumbering, checkOperators } = require(D + 'settings/catalog.js');
const { SECTIONS, checkOpt } = require(D + 'settings/server.catalog.js');
const S = require(D + 'settings/store.js');
const { fakeAdminDb, fakeWazoGlobal } = require('./fake-admin.js');
const { fakeDirectory } = require('./fake-directory.js');
const { fakeDb } = require('./fake-db.js');

const GC = { id: 'u-gc', name: 'Quentin', kind: 'GC', partnerId: null };
const PART = { id: 'u-p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };
const code400 = (re) => (e) => e.getStatus?.() === 400 && re.test(e.message);
function make(opt = {}) {
  const db = fakeAdminDb(opt), log = [], codes = [], W = fakeWazoGlobal();
  const audit = { log: async (e) => { log.push(e); } };
  const auth = { confirmCode: async (_u, c) => { codes.push(c); if (c !== '123456') throw Object.assign(new Error('Code incorrect'), { getStatus: () => 403 }); } };
  const admin = new AdminService(db, audit, auth, W.wazo);
  return { db, log, codes, W, admin, wz: new WazoAdminService(W.wazo, audit, admin), save: (v, code, seen = {}) => admin.save(GC, v, seen, code, '1.2.3.4') };
}
const item = (r, k) => r.items.find((x) => x.k === k);
beforeEach(() => S.forgetAll());

test('admin : un partenaire n’a accès à rien', async () => {
  const x = make(); const no = (e) => e.getStatus() === 403;
  for (const f of [() => x.admin.read(PART), () => x.admin.save(PART, {}, {}, undefined, ''), () => x.admin.state(PART), () => x.admin.test(PART, 'rps'), () => x.admin.newSynapseKey(PART, '123456', ''),
    () => x.wz.codes(PART), () => x.wz.setCode(PART, 'x', { code: '*1', enabled: true }, ''), () => x.wz.server(PART), () => x.wz.setSection(PART, 'voix', {}, [], '')]) await assert.rejects(f, no);
  assert.equal(x.W.calls.length, 0);
});

test('admin : chaque valeur d’origine passe son propre contrôle', () => {
  for (const d of SETTINGS) if (d.def !== '') assert.deepEqual(d.check(d.def), d.def, d.k);
});

test('admin : enregistrer s’applique tout de suite, survit au redémarrage, se remet à l’origine', async () => {
  const x = make(); const { ntpServer } = require(D + 'devices/clock.js'); const { reloadView } = require(D + 'devices/reload-state.js');
  let r = await x.save({ 'phones.ntp': 'ntp.gc.test', 'phones.reloadMinutes': 10, 'auth.maxFails': 5 });
  assert.equal(ntpServer(), 'ntp.gc.test');
  assert.equal(reloadView({ state: 'envoye', at: new Date(Date.now() - 5 * 60e3) }), 'envoye', 'dix minutes laissées au poste');
  assert.equal(item(r, 'phones.ntp').source, 'admin'); assert.equal(item(r, 'phones.ntp').by, 'Quentin');
  assert.equal(x.db.settings.size, 2, 'une valeur inchangée n’est pas enregistrée');
  assert.deepEqual(x.log.map((e) => [e.target, e.before.valeur, e.after.valeur]), [['Serveur de temps', 'fr.pool.ntp.org', 'ntp.gc.test'], ['Délai avant « Pas rechargé »', 3, 10]]);
  S.forgetAll(); assert.equal(ntpServer(), 'fr.pool.ntp.org');
  await x.admin.onModuleInit(); assert.equal(ntpServer(), 'ntp.gc.test', 'relu en base au démarrage');
  r = await x.save({ 'phones.ntp': null }); assert.equal(ntpServer(), 'fr.pool.ntp.org'); assert.equal(item(r, 'phones.ntp').source, 'def');
});

test('admin : la variable d’environnement sert tant que rien n’est réglé', async () => {
  process.env.TELORA_NTP_SERVER = 'ntp.env.test'; process.env.TELORA_CLOCK_NIGHTLY = '0';
  try {
    const x = make(); const { ntpServer, nightlyOn } = require(D + 'devices/clock.js');
    let r = await x.admin.read(GC); assert.equal(item(r, 'phones.ntp').value, 'ntp.env.test'); assert.equal(item(r, 'phones.ntp').source, 'env'); assert.equal(nightlyOn(), false);
    await x.save({ 'clock.nightly': true }); assert.equal(nightlyOn(), true); assert.equal(ntpServer(), 'ntp.env.test');
  } finally { delete process.env.TELORA_NTP_SERVER; delete process.env.TELORA_CLOCK_NIGHTLY; }
});

test('admin : valeurs refusées, tout ou rien', async () => {
  const x = make();
  await assert.rejects(x.save({ 'phones.ntp': 'ntp.ok.fr', 'auth.sessionHours': 200 }), code400(/1 à 24/));
  assert.equal(x.db.settings.size, 0, 'rien n’est enregistré');
  await assert.rejects(x.save({ 'auth.maxFails': '5' }), code400(/nombre/));
  await assert.rejects(x.save({ constructor: 1 }), code400(/inconnu/));
  await assert.rejects(x.save({ 'phones.ntp': 'a b' }), code400(/nom d’hôte/));
  await assert.rejects(x.save({ 'clients.outgoing': ['fr', 'prem'] }), code400(/inconnu/), 'les surtaxés ne s’ouvrent pas d’office');
  await assert.rejects(x.save({ 'alerts.nightStart': 6 }), code400(/différents/));
  await assert.rejects(x.save({ 'phones.defaults': { set: {}, raw: [{ k: 'account.1.sip_server.1.address', v: 'pirate.test' }] } }), code400(/interdit/));
});

test('admin : un collègue a changé le réglage entre-temps', async () => {
  const x = make(); await x.save({ 'auth.maxFails': 6 });
  await assert.rejects(x.save({ 'auth.maxFails': 7 }, undefined, { 'auth.maxFails': null }), (e) => e.getStatus() === 409 && /Quentin/.test(e.message));
  const at = item(await x.admin.read(GC), 'auth.maxFails').at; await x.save({ 'auth.maxFails': 7 }, undefined, { 'auth.maxFails': at }); assert.equal(S.num('auth.maxFails'), 7);
});

test('admin : secrets chiffrés, jamais renvoyés ni journalisés, code obligatoire', async () => {
  const x = make(); const { rpsConfig } = require(D + 'rps/yealink-rps.client.js'); const v = { 'rps.domain': 'eu-api.ymcs.yealink.com', 'rps.keyId': 'ident-42', 'rps.keySecret': 'secret-tres-long' };
  await assert.rejects(x.save(v), code400(/Code/)); await assert.rejects(x.save(v, '000000'), /incorrect/); assert.equal(x.db.settings.size, 0);
  const r = await x.save(v, '123456'); assert.deepEqual(rpsConfig(), { host: 'https://eu-api.ymcs.yealink.com', keyId: 'ident-42', keySecret: 'secret-tres-long' });
  const all = JSON.stringify([r, x.log, [...x.db.settings.values()]]); assert.ok(!all.includes('secret-tres-long') && !all.includes('ident-42'));
  assert.equal(item(r, 'rps.keySecret').set, true); assert.equal(item(r, 'rps.keySecret').value, null);
  await x.admin.onModuleInit(); assert.equal(rpsConfig().keySecret, 'secret-tres-long');
  await assert.rejects(x.save({ 'rps.domain': 'yealink.com.pirate.test' }, '123456'), code400(/yealink/), 'les clés ne partent que chez Yealink');
  await assert.rejects(x.save({ 'rps.domain': 'pirateyealink.com' }, '123456'), code400(/yealink/));
  // Clé de chiffrement changée (serveur migré sans elle) : Telora démarre et le signale.
  const k = process.env.TELORA_SECRET_KEY; process.env.TELORA_SECRET_KEY = Buffer.alloc(32, 9).toString('base64');
  try { await x.admin.onModuleInit(); assert.equal(rpsConfig(), null); assert.equal(item(await x.admin.read(GC), 'rps.keySecret').broken, true); } finally { process.env.TELORA_SECRET_KEY = k; }
});

test('admin : clé Synapse générée, acceptée par la liaison', async () => {
  const x = make(); const { SyncKeyGuard } = require(D + 'sync/sync-key.guard.js'); const g = new SyncKeyGuard();
  const ctx = (k) => ({ switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: `Bearer ${k}` }, ip: '1.1.1.1' }) }) });
  assert.throws(() => g.canActivate(ctx('x')), (e) => e.getStatus() === 503);
  const { key } = await x.admin.newSynapseKey(GC, '123456', ''); assert.match(key, /^[0-9a-f]{64}$/); assert.equal(g.canActivate(ctx(key)), true);
  assert.throws(() => g.canActivate(ctx('mauvaise')), (e) => e.getStatus() === 401); assert.ok(!JSON.stringify(x.log).includes(key));
  const { synapseUrl } = require(D + 'clients/clients.controller.js');
  await x.save({ 'synapse.url': 'https://synapse.test/clients/{id}' }, '123456'); assert.equal(synapseUrl('A 1'), 'https://synapse.test/clients/A%201');
  for (const u of ['http://synapse.test/{id}', 'https://{id}.pirate.test/', 'javascript:alert({id})', 'https://synapse.test/clients']) await assert.rejects(x.save({ 'synapse.url': u }, '123456'), code400(/Adresse/), u);
});

test('admin : numérotation et destinations d’un nouveau client', async () => {
  const x = make(); const n = { user: ['1000', '1999'], group: ['6000', '6099'], queue: ['7000', '7099'], conference: ['800', '899'] };
  await x.save({ 'clients.numbering': n, 'clients.outgoing': ['fr'] });
  const F = fakeDirectory({ partners: [{ id: 'p1', name: 'VIP', slug: 'vip', synapseId: null }] }); const { DirectoryService } = require(D + 'clients/directory.service.js');
  await new DirectoryService(F.db, F.wazo, { log: async () => {} }).createClient(GC, { name: 'Pharmacie', city: 'Cholet', partnerId: 'p1' }, '');
  const ctx = F.calls.find((c) => c[1] === '/confd/1.1/contexts' && c[3]?.type === 'internal')[3];
  assert.deepEqual(ctx.user_ranges, [{ start: '1000', end: '1999' }]); assert.deepEqual(ctx.group_ranges, [{ start: '6000', end: '6099' }]);
  const ext = F.outcalls[0].extensions.map((e) => e.exten); assert.ok(ext.includes('112') && ext.includes('_0[1-7]XXXXXXXX')); assert.ok(!ext.some((e) => e.startsWith('_00') || e.startsWith('_080')));
  assert.deepEqual(F.clients[0].meta.numbering, n);
  assert.throws(() => checkNumbering({ ...n, group: ['1500', '1600'] }), /croise/); assert.throws(() => checkNumbering({ ...n, user: ['100', '1999'] }), /autant de chiffres/);
  assert.throws(() => checkNumbering({ ...n, user: ['0100', '0199'] }), /sans 0/); assert.throws(() => checkNumbering({ ...n, user: ['100000', '199999'] }), /dix mille/); assert.throws(() => checkNumbering(null), /Utilisateurs/);
});

test('admin : ajouter un opérateur, l’utiliser, puis ne plus pouvoir le supprimer', async () => {
  const clients = []; const x = make({ clients }); const T = require(D + 'ops/trunk.rules.js');
  const base = item(await x.admin.read(GC), 'operators.models').value; const sewan = { id: 'sewan', l: 'Sewan', host: 'sip.sewan.test', port: 5061, transport: 'tls', domain: '', proxy: '', backup: '', register: true, cidFormat: '+E164' };
  const trunk = { model: 'sewan', label: 'Sewan 1', username: 'gc42', register: true, host: '', port: 0, codecs: [], cidFormat: '', transport: '' };
  assert.match(T.checkTrunk(trunk, T.normParams(trunk), {}, false), /Opérateur inconnu/);
  assert.match(T.checkTrunk({ ...trunk, model: 'constructor' }, T.normParams({ ...trunk, model: 'constructor' }), {}, false), /Opérateur inconnu/);
  await x.save({ 'operators.models': [...base, sewan], 'operators.codecs': ['g722', 'alaw'] });
  const p = T.normParams(trunk); assert.equal(T.checkTrunk(trunk, p, {}, false), null); assert.deepEqual([p.host, p.port, p.transport, p.cidFormat, p.codecs], ['sip.sewan.test', 5061, 'tls', '+E164', ['g722', 'alaw']]);
  assert.equal(T.readParams({}, {}, { model: 'sewan' }).model, 'sewan');
  clients.push({ meta: { racc: { trunks: { 3: { model: 'sewan' } } } } });
  await assert.rejects(x.save({ 'operators.models': base }), code400(/Sewan : utilisé par 1 trunk/)); await assert.rejects(x.save({ 'operators.models': null }), code400(/Sewan/));
  assert.throws(() => checkOperators(base.slice(1)), /UNYC : opérateur d’origine/); assert.throws(() => checkOperators([...base, { ...sewan, host: 'sip:x' }]), /nom d’hôte/); assert.throws(() => checkOperators([...base, { ...sewan, l: 'unyc' }]), /portent ce nom/);
});

test('admin : réglages de départ des postes d’un nouveau client', async () => {
  const x = make(); const { ensureClientCfg } = require(D + 'devices/provd-chain.js'); const posts = [];
  await x.save({ 'phones.defaults': { set: { locale: 'en_US', y_csta: '1' }, raw: [{ k: 'features.dnd.allow', v: '0' }] } });
  await ensureClientCfg({ provd: async (m, p, b) => { if (m === 'GET') throw new Error('404'); posts.push(b); } }, 't1');
  const raw = posts[0].config.raw_config; assert.equal(raw.locale, 'en_US'); assert.match(raw.X_telora_extra_client, /features\.csta_control\.enable = 1\nfeatures\.dnd\.allow = 0/);
});

test('admin : sécurité appliquée à la connexion', async () => {
  const x = make(); await x.save({ 'auth.maxFails': 3, 'auth.lockMinutes': 30, 'auth.sessionHours': 4, 'auth.inviteHours': 24 });
  const { AuthService } = require(D + 'auth/auth.service.js'); const { AccountsService } = require(D + 'accounts/accounts.service.js'); const db = fakeDb(); const a = new AuthService(db, { log: async () => {} });
  db.users[0].passwordHash = await AuthService.hashPassword('Bonne phrase 42'); db.users[0].failedLogins = 0; db.users[0].lockedUntil = null;
  await a.login('quentin@gc.fr', 'Bonne phrase 42', '', ''); const h = (db.sessions.at(-1).expiresAt - Date.now()) / 36e5; assert.ok(h > 3.9 && h <= 4);
  for (let i = 0; i < 3; i++) await assert.rejects(a.login('quentin@gc.fr', 'non', '', ''));
  const m = (db.users[0].lockedUntil - Date.now()) / 6e4; assert.ok(m > 29 && m <= 30, 'bloqué 30 minutes au troisième essai');
  process.env.APP_ORIGIN = 'https://telora.test'; const inv = await new AccountsService(db, { log: async () => {} }).create(GC, { name: 'Léa', email: 'lea@gc.fr', kind: 'GC' }, '');
  const v = (new Date(inv.expiresAt) - Date.now()) / 36e5; assert.ok(v > 23.9 && v <= 24);
});

test('codes de service : modifier, désactiver, refuser un doublon', async () => {
  const x = make(); const l = (await x.wz.codes(GC)).codes; const by = (k) => l.find((c) => c.k === k);
  assert.deepEqual([by('fwdunc').code, by('fwdunc').more, by('fwdunc').l], ['*21', true, 'Renvoi immédiat']); assert.equal(by('pickup').enabled, false);
  await x.wz.setCode(GC, by('fwdunc').id, { code: '*61', enabled: true }, ''); assert.equal(x.W.features.find((f) => f.feature === 'fwdunc').exten, '_*61.', 'le numéro attendu après le code est gardé');
  await x.wz.setCode(GC, by('vmusermsg').id, { code: '*55', enabled: true }, ''); assert.equal(S.knownCode('vmusermsg', '*98'), '*55', 'touche Messagerie des Yealink');
  await assert.rejects(x.wz.setCode(GC, by('fwdbusy').id, { code: '*61', enabled: true }, ''), (e) => e.getStatus() === 409 && /Renvoi immédiat/.test(e.message));
  for (const c of ['112', '*', '21', '*2X', '_*5']) await assert.rejects(x.wz.setCode(GC, by('fwdbusy').id, { code: c, enabled: true }, ''), code400(/Code/), c);
  assert.ok(x.W.calls.every((c) => c[2] === null), 'toujours sans client'); assert.deepEqual(x.log[0].after, { code: '*61', actif: true });
});

test('serveur : seul ce qui change est écrit, le reste de la section est gardé', async () => {
  const x = make(); const r = await x.wz.setSection(GC, 'messagerie', { maxsecs: '180', emailsubject: 'Message de ${VM_CALLERID}' }, [], '');
  const v = x.W.sections['voicemail/general']; assert.equal(v.maxsecs, '180'); assert.equal(v.mailcmd, '/usr/sbin/sendmail -t'); assert.ok(!('dialout' in v));
  assert.equal(r.opts.find((o) => o.k === 'maxsecs').v, '180'); assert.match(r.extra.find((e) => e.k === 'mailcmd').locked, /commande/);
  assert.deepEqual(x.log[0].before, { maxsecs: '0', emailsubject: 'Messagerie Wazo' });
  await x.wz.setSection(GC, 'messagerie', {}, ['maxsecs'], ''); assert.ok(!('maxsecs' in x.W.sections['voicemail/general']));
  const n = x.W.calls.filter((c) => c[0] === 'PUT').length; await x.wz.setSection(GC, 'messagerie', { maxmsg: '100' }, [], ''); assert.equal(x.W.calls.filter((c) => c[0] === 'PUT').length, n, 'rien à écrire');
});

test('serveur : deux enregistrements en même temps ne s’écrasent pas', async () => {
  const x = make(); await Promise.all([x.wz.setSection(GC, 'voix', { rtpend: '30000' }, [], ''), x.wz.setSection(GC, 'voix', { icesupport: 'yes' }, [], '')]);
  assert.deepEqual([x.W.sections['rtp/general'].rtpend, x.W.sections['rtp/general'].icesupport], ['30000', 'yes']);
});

test('serveur : commandes et valeurs dangereuses refusées', async () => {
  const x = make(); const no = (k, set, re, del = []) => assert.rejects(x.wz.setSection(GC, k, set, del, ''), code400(re), JSON.stringify(set));
  await no('messagerie', { externnotify: '/bin/sh' }, /verrouillé/); await no('messagerie', { MAILCMD: 'x' }, /verrouillé/); await no('messagerie', {}, /verrouillé/, ['mailcmd']); await no('messagerie', { dialout: 'internal' }, /verrouillé/);
  await no('conferences', { record_command: 'x' }, /verrouillé/); await no('conferences', { record_file: '/x' }, /verrouillé/);
  await no('messagerie', { emailbody: '${SHELL(id)}' }, /variables/); await no('messagerie', { emailbody: '${VM_NAME}${SHELL(id)}' }, /variables/); await no('messagerie', { emailbody: '$[1+1]' }, /variables/);
  await no('messagerie', { emailbody: 'a\n[autre]' }, /retour à la ligne/); await no('messagerie', { 'a]b': 'x' }, /lettres/); await no('messagerie', { fromstring: 'a;b' }, /point-virgule/);
  await no('voix', { rtpstart: '19950' }, /au moins 100/); await no('encours', { blindxfer: '*2' }, /sert déjà/); await no('sip', { inconnu: '1' }, /inconnu de ce serveur/);
  await assert.rejects(x.wz.setSection(GC, 'applicationmap', {}, [], ''), (e) => e.getStatus() === 404); assert.ok(!x.W.calls.some((c) => c[0] === 'PUT'));
  await x.wz.setSection(GC, 'sip', { debug: 'no' }, [], ''); assert.equal(x.W.sections['pjsip/global'].endpoint_identifier_order, 'auth_username,username,ip');
  for (const s of SECTIONS) for (const o of s.opts) if (o.d) assert.equal(checkOpt(s, o.k, o.d), o.d, `${s.k}.${o.k}`);
});

test('état : chaque panne est montrée, aucun secret', async () => {
  process.env.WAZO_USER = 'svc-telora'; const x = make({ clients: [{ meta: null }] }); let s = await x.admin.state(GC);
  assert.equal(s.wazo.msg, 'Version 25.17'); assert.equal(s.db.msg, 'PostgreSQL 16.4'); assert.equal(s.clients, 1);
  assert.ok(!JSON.stringify(s).includes(process.env.TELORA_SECRET_KEY) && !JSON.stringify(s).includes('svc-telora'));
  x.W.wazo.get = async () => { throw new Error('Wazo injoignable'); }; s = await x.admin.state(GC); assert.deepEqual(s.wazo, { ok: false, msg: 'Wazo injoignable' });
  const srv = await x.wz.server(GC); assert.ok(srv.sections.every((z) => z.err));
});

test('admin : valeurs d’appel proposées à la création, horaires et jours fériés', async () => {
  const x = make(); const C = require(D + 'config/call-defaults.js'); const at = (s) => new Date(s + 'T12:00:00Z');
  assert.deepEqual([2024, 2025, 2026, 2027, 2038].map((y) => C.easter(y).toISOString().slice(0, 10)), ['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2038-04-25']);
  assert.deepEqual(C.holidayDates(at('2026-01-02')), ['01/01', '06/04', '01/05', '08/05', '14/05', '25/05', '14/07', '15/08', '01/11', '11/11', '25/12']);
  assert.deepEqual(C.holidayDates(at('2026-12-22')).slice(1, 6), ['29/03', '01/05', '06/05', '08/05', '17/05'], 'fêtes mobiles passées : dates de 2027');
  assert.deepEqual(C.holidayDates(at('2027-05-17')), C.holidayDates(at('2027-01-02')), 'mêmes dates jusqu’au lundi de Pentecôte compris');
  assert.equal(C.holidayDates(at('2027-05-18'))[1], '17/04', 'puis celles de 2028');
  // Fêtes mobiles des années passées : Wazo les répéterait chaque année au mauvais jour.
  const M = C.movedHolidays(at('2026-12-25')); assert.equal(M.y, 2027);
  assert.deepEqual(M.days.filter((m) => m.y === 2026), [{ from: '06/04', to: '29/03', l: 'Lundi de Pâques', y: 2026 }, { from: '14/05', to: '06/05', l: 'Ascension', y: 2026 }, { from: '25/05', to: '17/05', l: 'Lundi de Pentecôte', y: 2026 }]);
  assert.deepEqual(C.movedHolidays(at('2026-04-10')).days.filter((m) => m.y === 2026), [], 'les dates de l’année en cours ne sont jamais signalées');
  for (let y = 2024; y < 2060; y++) { const now = at(`${y}-12-25`), good = C.holidayDates(now); assert.ok(C.movedHolidays(now).days.every((m) => !good.includes(m.from) && good.includes(m.to)), `${y} : une bonne date n’est jamais remplacée`); }
  let d = C.callDefaults(null); assert.deepEqual([d.first.grp, d.grp.strat, d.grp.ring, d.files.max, d.files.pos, d.over], [602, 'all', 20, 2, true, 'vm']);
  await x.save({ 'calls.groupRing': 30, 'calls.groupStrat': 'seq', 'calls.queuePos': false, 'calls.over': 'hang', 'calls.holidays': ['jan1', 'paques'], 'calls.hours': { days: [5, 0], bands: [[8, 18.25]] } });
  d = C.callDefaults({ user: ['2000', '2999'], group: ['6000', '6001'], queue: ['7000', '7999'], conference: ['8000', '8999'] });
  assert.deepEqual([d.first.user, d.first.grp, d.first.files, d.grp.strat, d.grp.ring, d.files.pos, d.over], [2020, 6001, 7001, 'seq', 30, false, 'hang']);
  assert.deepEqual(C.weekOf(), [[[8, 18.25]], [], [], [], [], [[8, 18.25]], []]); assert.deepEqual(C.fixedHolidays(), ['01/01']);
  for (const v of [{ days: [], bands: [[8, 9]] }, { days: [0], bands: [] }, { days: [0], bands: [[9, 8]] }, { days: [0], bands: [[8, 12], [11, 14]] }, { days: [0], bands: [[8.1, 9]] }, { days: [7], bands: [[8, 9]] }, null]) await assert.rejects(x.save({ 'calls.hours': v ?? {} }), code400(/Horaires types/));
  await assert.rejects(x.save({ 'calls.groupStrat': 'x' }), code400(/choix inconnu/));
});
