// RPS Yealink (API YMCS v2) : jeton, ajout, mise à jour, conflit 800004, numéro de série manquant.
// Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { RpsService } = require('../dist/rps/rps.service.js');
const { resetRpsTokens } = require('../dist/rps/yealink-rps.client.js');

const DEV = 'a'.repeat(32), GC = { id: 'gc', name: 'Quentin', kind: 'GC' };
const real = global.fetch;
let calls, rps, token, rows, audit, confd;

// Faux serveur YMCS : `rps` est la liste des appareils chez Yealink (id, mac, sn, uniqueServerUrl).
function fakeYmcs({ addByMacOk = false, other = new Set(), expire = false } = {}) {
  global.fetch = async (url, init) => {
    const path = new URL(url).pathname; const h = init.headers; const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ path, method: init.method, h, body });
    const res = (status, j) => ({ status, ok: status < 400, json: async () => { if (j === undefined) throw new Error('vide'); return j; } });
    assert.ok(h.timestamp && h.nonce && h.nonce.length <= 32, 'timestamp et nonce');
    if (path === '/v2/token') {
      assert.equal(h.Authorization, `Basic ${Buffer.from('ID:SECRET').toString('base64')}`);
      assert.deepEqual(body, { grant_type: 'client_credentials' });
      token++; return res(200, { access_token: `tok${token}`, token_type: 'bearer', expires_in: 86400 });
    }
    if (expire && h.Authorization === 'Bearer tok1') return res(401, { code: '900401', message: 'expired' });
    assert.match(h.Authorization, /^Bearer tok\d$/);
    if (path === '/v2/rps/listDevices') return res(200, { total: 0, data: rps.filter((d) => d.mac === body.filter.mac) });
    if (path === '/v2/rps/devices') {
      if (other.has(body.mac)) return res(400, { code: '800004', requestId: 'r', message: 'added by another enterprise' });
      if (rps.some((d) => d.mac === body.mac)) return res(400, { code: '800003', message: 'exists' });
      rps.push({ id: `id${rps.length + 1}`, ...body }); return res(201, { id: 'x' });
    }
    if (path === '/v2/rps/addDevicesByMac') {
      if (!addByMacOk) return res(403, { code: '900403', message: 'forbidden' });
      body.forEach((b) => rps.push({ id: `id${rps.length + 1}`, ...b })); return res(200, { total: 1, successCount: 1, failureCount: 0, errors: [] });
    }
    const m = path.match(/^\/v2\/rps\/devices\/(.+)$/);
    if (m && init.method === 'PATCH') { Object.assign(rps.find((d) => d.id === m[1]), body); return res(204, undefined); }
    if (path === '/v2/rps/delDevices') { rps = rps.filter((d) => !body.deviceIds.includes(d.mac)); return res(200, { total: 1, successCount: 1, failureCount: 0, errors: [] }); }
    return res(404, { code: '900404' });
  };
}

function service() {
  const prisma = {
    client: { findUnique: async () => ({ id: 'c1', name: 'Cabinet', wazoTenantUuid: 'T1' }) },
    rpsDevice: {
      upsert: async ({ where, create, update }) => { rows[where.mac] = { ...(rows[where.mac] ?? create), ...update }; },
      findUnique: async ({ where }) => rows[where.mac] ?? null,
      deleteMany: async ({ where }) => { delete rows[where.mac]; },
    },
  };
  const wazo = {
    get: async (p) => p.includes('/provisioning/networking') ? { provision_http_base_url: 'https://prov.test' } : { ...confd },
    put: async (p, b) => { confd = { ...confd, ...b }; },
    provd: async () => ({ param: { value: 'CLE' } }),
  };
  audit = []; const au = { log: async (e) => audit.push(e) };
  return new RpsService(prisma, wazo, au, { get: async () => ({ id: 'c1', name: 'Cabinet', wazoTenantUuid: 'T1' }) });
}

beforeEach(() => {
  process.env.RPS_DOMAINE = 'eu-api.ymcs.yealink.com'; process.env.RPS_AccessKey_ID = 'ID'; process.env.RPS_AccessKey_Secret = 'SECRET';
  calls = []; rps = []; token = 0; rows = {}; resetRpsTokens();
  confd = { id: DEV, mac: '80:5e:c0:55:08:0d', vendor: 'Yealink', sn: '3012345678' };
});
afterEach(() => { global.fetch = real; });
const MAC = '805ec055080d', URL_ = 'https://prov.test/CLE/';

test('ajout : jeton demandé une fois, MAC sans séparateur, SN, lien du client et remarque', async () => {
  fakeYmcs(); const s = service();
  await s.syncDevice('c1', DEV, { name: 'Quentin' });
  assert.equal(token, 1);
  assert.deepEqual(rps.map(({ id, ...r }) => r), [{ mac: MAC, sn: '3012345678', uniqueServerUrl: URL_, remark: 'Telora Cabinet' }]);
  assert.equal(rows['805EC055080D'].state, 'OK');
  assert.equal(audit.at(-1).ok, true);
  await s.syncDevice('c1', DEV); // le jeton est gardé en mémoire
  assert.equal(token, 1);
  const json = JSON.stringify([audit, rows]); assert.ok(!json.includes('SECRET') && !json.includes('tok1'));
});

test('rejouer : la MAC déjà chez nous est mise à jour (PATCH), pas dupliquée', async () => {
  fakeYmcs(); rps.push({ id: 'id9', mac: MAC, sn: '3012345678', uniqueServerUrl: 'http://ancien/' });
  await service().syncDevice('c1', DEV);
  assert.equal(rps.length, 1); assert.equal(rps[0].uniqueServerUrl, URL_);
  assert.ok(calls.some((c) => c.method === 'PATCH' && c.path === '/v2/rps/devices/id9'));
  assert.ok(!calls.some((c) => c.path === '/v2/rps/devices' && c.method === 'POST'));
  assert.equal(rows['805EC055080D'].state, 'OK');
});

test('jeton expiré : un 401 redemande un jeton et rejoue l’appel', async () => {
  fakeYmcs({ expire: true });
  await service().syncDevice('c1', DEV);
  assert.equal(token, 2); assert.equal(rows['805EC055080D'].state, 'OK');
});

test('MAC déjà chez un autre compte Yealink (800004) : erreur lisible avec le code, rien d’écrasé', async () => {
  fakeYmcs({ other: new Set([MAC]) });
  await service().syncDevice('c1', DEV);
  const r = rows['805EC055080D'];
  assert.equal(r.state, 'ERREUR'); assert.match(r.lastError, /MAC déjà enregistrée dans un autre compte Yealink/); assert.match(r.lastError, /800004/);
  assert.equal(audit.at(-1).ok, false);
});

test('sans numéro de série : addDevicesByMac refusé (permission) => « Numéro de série requis pour le RPS »', async () => {
  fakeYmcs(); confd.sn = undefined;
  await service().syncDevice('c1', DEV);
  assert.ok(calls.some((c) => c.path === '/v2/rps/addDevicesByMac'));
  assert.equal(rows['805EC055080D'].state, 'ERREUR'); assert.equal(rows['805EC055080D'].lastError, 'Numéro de série requis pour le RPS');
});

test('sans numéro de série mais permission Yealink accordée : ajout par MAC', async () => {
  fakeYmcs({ addByMacOk: true }); confd.sn = undefined;
  await service().syncDevice('c1', DEV);
  assert.equal(rows['805EC055080D'].state, 'OK'); assert.equal(rps[0].mac, MAC); assert.equal(rps[0].sn, undefined);
});

test('renvoi avec un numéro de série saisi : enregistré sur le poste puis envoyé au RPS', async () => {
  fakeYmcs(); confd.sn = undefined; const s = service();
  await s.syncDevice('c1', DEV);
  assert.equal(rows['805EC055080D'].state, 'ERREUR');
  assert.equal((await s.view(GC, 'c1', DEV)).sn, null);
  const v = await s.resend(GC, 'c1', DEV, '1.2.3.4', ' SN999 ');
  assert.equal(confd.sn, 'SN999'); assert.equal(v.state, 'OK'); assert.equal(v.sn, 'SN999');
  assert.equal(rps.find((d) => d.mac === MAC).sn, 'SN999');
  assert.ok(audit.some((a) => a.action === 'Numéro de série du poste renseigné'));
});

test('suppression : retrouvé par MAC puis supprimé ; absent chez Yealink : rien à faire', async () => {
  fakeYmcs(); const s = service();
  await s.syncDevice('c1', DEV);
  await s.unregister('c1', '80:5e:c0:55:08:0d');
  assert.equal(rps.length, 0); assert.equal(rows['805EC055080D'], undefined);
  const n = calls.length; await s.unregister('c1', '80:5e:c0:55:08:0d');
  assert.ok(!calls.slice(n).some((c) => c.path === '/v2/rps/delDevices'));
});

test('jamais bloquant : Yealink injoignable => état ERREUR sans exception', async () => {
  global.fetch = async () => { throw new Error('boom'); };
  await service().syncDevice('c1', DEV);
  assert.equal(rows['805EC055080D'].state, 'ERREUR'); assert.match(rows['805EC055080D'].lastError, /injoignable/);
});
