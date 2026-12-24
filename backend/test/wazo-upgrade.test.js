// Bouton « Mettre à jour » de Wazo : le script de l'hôte sur un faux incus, puis Telora.
require('reflect-metadata');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const D = '../dist/';
const { WazoUpdateService } = require(D + 'settings/wazo-update.service.js');
const { WazoUpgradeService } = require(D + 'settings/wazo-upgrade.service.js');
const { InfraService } = require(D + 'alerts/infra.service.js');
const S = require(D + 'settings/store.js');
const { fakeAdminDb, fakeWazoGlobal, fakeReleases } = require('./fake-admin.js');
const GC = { id: 'u', name: 'Quentin', kind: 'GC' }, PART = { id: 'p', name: 'P', kind: 'PARTNER' };
const SCRIPT = path.join(__dirname, '../../deploy/telora-maj-wazo.py');
const ID = '11111111-2222-4333-8444-555555555555';

let dir, faux;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maj-')); faux = path.join(dir, 'incus.json'); process.env.TELORA_MAJ_DIR = dir;
  fs.mkdirSync(path.join(dir, 'demande')); fs.mkdirSync(path.join(dir, 'etat'));
});
const incus = (pannes = [], more = {}) => fs.writeFileSync(faux, JSON.stringify({ tourne: true, installee: '26.11', proposee: '26.12', copies: {}, casse: false, ouvert: false, appels: [], pannes, ...more }));
const wz = () => JSON.parse(fs.readFileSync(faux, 'utf8'));
const reqFile = () => path.join(dir, 'demande', 'demande.json');
const demande = (o = {}) => fs.writeFileSync(reqFile(), JSON.stringify({ id: ID, vers: '26.12', quand: new Date(Date.now() - 1000).toISOString(), ...o }));
const etat = () => JSON.parse(fs.readFileSync(path.join(dir, 'etat', 'etat.json'), 'utf8'));
const setEtat = (o) => fs.writeFileSync(path.join(dir, 'etat', 'etat.json'), JSON.stringify(o));
function tour() {
  const r = spawnSync('python3', [SCRIPT], { encoding: 'utf8', env: { ...process.env, PATH: `${path.join(__dirname, 'faux-incus')}:${process.env.PATH}`, FAUX_INCUS: faux, TELORA_MAJ: dir, TELORA_MAJ_LOG: path.join(dir, 'log'), TELORA_MAJ_PAS: '0' } });
  assert.equal(r.status, 0, r.stderr); return etat();
}

test('hôte : sauvegarde à l’arrêt, mise à jour, contrôle, deux copies gardées', () => {
  incus([], { copies: { 'telora-avant-26-9-20260101-2200': '26.09', 'telora-avant-26-10-20261101-2200': '26.10', 'copie-de-quentin': '26.10' } }); demande();
  const e = tour(); assert.deepEqual([e.phase, e.resultat, e.de, e.vers, e.message], ['fini', 'ok', '26.11', '26.12', '']);
  const s = wz(); assert.equal(s.installee, '26.12'); assert.ok(s.tourne); assert.ok(!fs.existsSync(reqFile()));
  const k = Object.keys(s.copies); assert.equal(k.length, 3); assert.ok(k.includes('copie-de-quentin'), 'une copie faite à la main reste'); assert.ok(!k.includes('telora-avant-26-9-20260101-2200'));
  assert.equal(s.copies[k.at(-1)], '26.11');
  const order = ['-- wazo-upgrade -d', 'stop wazo', 'snapshot create', 'start wazo', '-- wazo-upgrade -f'].map((x) => s.appels.findIndex((a) => a.includes(x)));
  assert.deepEqual(order, [...order].sort((a, b) => a - b)); assert.ok(order[0] >= 0);
});

test('hôte : rien avant l’heure, rien deux fois, rien trop tard', () => {
  incus(); demande({ quand: new Date(Date.now() + 3600_000).toISOString() }); let e = tour(); assert.ok(e.vu); assert.equal(e.phase, undefined); assert.ok(fs.existsSync(reqFile()));
  demande({ quand: new Date(Date.now() - 40 * 60_000).toISOString() }); e = tour(); assert.equal(e.resultat, 'refus'); assert.match(e.message, /Heure prévue dépassée/);
  demande(); tour(); assert.deepEqual(wz().appels, [], 'même demande : ignorée');
});

test('hôte : une demande truquée est ignorée', () => {
  incus(); const quand = new Date().toISOString();
  for (const t of ['{', '[]', '{"id":1}', 'x'.repeat(5000), JSON.stringify({ id: ID, vers: '26.12; reboot', quand }), JSON.stringify({ id: ID, vers: '26.12', quand: 'maintenant' }), JSON.stringify({ id: '../../etc/passwd', vers: '26.12', quand })]) { fs.writeFileSync(reqFile(), t); assert.equal(tour().phase, undefined, t.slice(0, 40)); }
  fs.rmSync(reqFile()); const but = path.join(dir, 'vraie.json'); fs.writeFileSync(but, JSON.stringify({ id: ID, vers: '26.12', quand })); fs.symlinkSync(but, reqFile());
  assert.equal(tour().phase, undefined, 'lien refusé'); assert.deepEqual(wz().appels, []);
});

test('hôte : refus avant toute coupure', () => {
  for (const [pannes, more, msg] of [[['depots'], {}, /injoignables/], [[], { installee: '26.12' }, /déjà la dernière/], [[], { proposee: '27.01' }, /propose 27\.01/], [[], { casse: true }, /pas en bon état/]]) {
    fs.rmSync(path.join(dir, 'etat', 'etat.json'), { force: true }); incus(pannes, more); demande(); const e = tour();
    assert.equal(e.resultat, 'refus'); assert.match(e.message, msg); assert.ok(!wz().appels.some((a) => a.startsWith('stop')), 'Wazo jamais arrêté');
  }
});

test('hôte : sauvegarde impossible, Wazo repart sans mise à jour', () => {
  incus(['copie']); demande(); const e = tour(); assert.equal(e.resultat, 'refus'); assert.match(e.message, /Sauvegarde impossible/);
  const s = wz(); assert.ok(s.tourne); assert.equal(s.installee, '26.11'); assert.ok(!s.appels.some((a) => a.includes('wazo-upgrade -f')));
});

test('hôte : retour à l’ancienne version si Wazo va mal après', () => {
  for (const [panne, msg] of [['casse', /ne répond pas/], ['code2', /code 2/], ['ouvert', /sans clé/]]) {
    fs.rmSync(path.join(dir, 'etat', 'etat.json'), { force: true }); incus([panne]); demande(); const e = tour();
    assert.equal(e.resultat, 'restaure', panne); assert.match(e.message, msg); const s = wz(); assert.equal(s.installee, '26.11'); assert.ok(s.tourne && !s.casse && !s.ouvert);
  }
  fs.rmSync(path.join(dir, 'etat', 'etat.json')); incus(['casse', 'retour']); demande(); assert.equal(tour().resultat, 'grave');
});

test('hôte : mise à jour gardée mais signalée', () => {
  incus(['operateur']); demande(); let e = tour(); assert.equal(e.resultat, 'avertissement'); assert.match(e.message, /1 opérateur enregistré sur 2/); assert.equal(wz().installee, '26.12');
  fs.rmSync(path.join(dir, 'etat', 'etat.json')); incus(['code4']); demande(); e = tour(); assert.equal(e.resultat, 'avertissement');
});

test('hôte : serveur redémarré en pleine mise à jour', () => {
  incus([], { tourne: false }); setEtat({ id: ID, phase: 'encours', etape: 'installation', copie: 'telora-avant-x' });
  const e = tour(); assert.equal(e.resultat, 'grave'); assert.match(e.message, /interrompue.*Wazo répond.*telora-avant-x/); assert.ok(wz().tourne);
});

// ---------- Telora ----------
async function make(version = '26.11') {
  const db = fakeAdminDb(), upd = new WazoUpdateService(db, fakeWazoGlobal({ version }).wazo); upd.fetchReleases = fakeReleases; await upd.checkNow(GC);
  const log = []; const auth = { confirmCode: async (_u, c) => { if (c !== '123456') throw Object.assign(new Error('Code incorrect'), { getStatus: () => 403 }); } };
  return { log, s: new WazoUpgradeService(db, { log: async (e) => { log.push(e); } }, auth, upd) };
}
const vu = () => new Date().toISOString();
const ok = (o = {}) => ({ at: new Date(Date.now() + 3600_000).toISOString(), to: '26.12', code: '123456', ...o });

test('Telora : prévoit puis annule, avec le code', async () => {
  setEtat({ vu: vu() }); const x = await make();
  await assert.rejects(x.s.plan(GC, ok({ code: '000000' }), ''), /Code incorrect/); assert.ok(!fs.existsSync(reqFile()));
  const v = await x.s.plan(GC, ok(), ''); assert.equal(v.plan.to, '26.12'); assert.equal(v.plan.by, 'Quentin');
  await assert.rejects(x.s.plan(GC, ok(), ''), /déjà prévue/);
  assert.equal((await x.s.cancel(GC, '')).plan, null); assert.ok(!fs.existsSync(reqFile())); assert.deepEqual(x.log.map((l) => l.action), ['Mise à jour de Wazo prévue', 'Mise à jour de Wazo annulée']);
});

test('Telora : refuse ce qui n’a pas de sens', async () => {
  const x = await make(); await assert.rejects(x.s.plan(GC, ok(), ''), /ne répond pas/, 'service de l’hôte absent');
  setEtat({ vu: new Date(Date.now() - 600_000).toISOString() }); assert.equal((await x.s.view(GC)).ready, false);
  setEtat({ vu: vu() });
  for (const o of [{ at: new Date(Date.now() - 3600_000).toISOString() }, { at: new Date(Date.now() + 40 * 24 * 3600_000).toISOString() }, { to: '26.11' }]) await assert.rejects(x.s.plan(GC, ok(o), ''));
  await assert.rejects((await make('26.12')).s.plan(GC, ok(), ''), /Aucune mise à jour/);
  for (const f of [() => x.s.view(PART), () => x.s.plan(PART, ok(), ''), () => x.s.cancel(PART, '')]) await assert.rejects(f(), (e) => e.getStatus() === 403);
  setEtat({ vu: vu(), id: ID, phase: 'encours', etape: 'installation', vers: '26.12', debut: vu() });
  await assert.rejects(x.s.plan(GC, ok(), ''), /en cours/); await assert.rejects(x.s.cancel(GC, ''), /ne peut plus/);
});

test('Telora et hôte ensemble : la demande est lue, le résultat affiché, annoncé une seule fois', async (t) => {
  const url = `https://discord.com/api/webhooks/123456789012345678/${'i'.repeat(68)}`, out = []; S.remember('discord.infra', url);
  const real = globalThis.fetch; globalThis.fetch = async (_u, o) => { out.push(JSON.parse(o.body).content); return new Response(null, { status: 204 }); }; t.after(() => { globalThis.fetch = real; S.forget('discord.infra'); });
  incus(); tour(); const x = await make(); await x.s.plan(GC, ok({ at: new Date().toISOString() }), ''); tour();
  const v = await x.s.view(GC); assert.equal(v.plan, null); assert.equal(v.last.result, 'ok'); assert.equal(v.last.by, 'Quentin'); assert.equal(wz().installee, '26.12');
  await x.s.tick(); await x.s.tick(); assert.equal(x.log.length, 2); assert.equal(x.log[1].actorName, 'Telora');
  assert.equal(out.length, 2); assert.match(out[1], /réussie/);
  // Pendant la coupure voulue, le salon ne crie pas « Wazo ne répond plus ».
  setEtat({ vu: vu(), id: ID, phase: 'encours', etape: 'installation', vers: '26.12', debut: vu() });
  const i = new InfraService({ $queryRaw: async () => 1 }, { get: async () => { throw new Error('x'); } }); i.diskFree = async () => 50;
  for (let n = 0; n < 5; n++) await i.tick(); assert.equal(out.length, 2); setEtat({ vu: vu() }); for (let n = 0; n < 3; n++) await i.tick(); assert.equal(out.length, 3);
});
