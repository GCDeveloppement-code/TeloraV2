// Charge du serveur : le script de l'hôte sur de faux /proc, les calculs, puis le service.
require('reflect-metadata');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const R = require('../dist/load/load.rules.js');
const { LoadService } = require('../dist/load/load.service.js');
const { httpTimer, takeHttp } = require('../dist/load/http-timer.js');
const S = require('../dist/settings/store.js'), A = require('../dist/alerts/discord.js');
const F = require('./fake-load.js');
const GC = { id: 'u', name: 'Quentin', kind: 'GC' }, PART = { id: 'p', name: 'P', kind: 'PARTNER' };
const DAY = 86_400_000, MIN = 60_000;
beforeEach(() => { S.forgetAll(); A.resetAlerts(); process.env.TELORA_MAJ_DIR = '/nulle/part'; });

// ---------- hôte ----------
const ETATS = `
                                             ...........Receive......... .........Transmit..........
 BridgeId ChannelId ........ UpTime.. Codec.   Count    Lost Pct  Jitter   Count    Lost Pct  Jitter RTT....
 3306ca50 uac-00000002       00:00:12 ulaw      589       0    0   0.000    589       0    0   0.001   0.000
 3306ca50 uas-00000003       00:01:12 alaw       58K     3K    5   0.004     59K      0    0   0.042   0.010
 PJSIP/uac-000001f6 not valid`;
function rig() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hote-')), root = path.join(d, 'root'), bin = path.join(d, 'bin'); fs.mkdirSync(bin); fs.mkdirSync(path.join(d, 'base/etat'), { recursive: true });
  const w = (p, t) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), t); };
  const exe = (n, body) => { fs.writeFileSync(path.join(bin, n), `#!/bin/sh\necho "${n} $*" >> ${d}/appels\n${body}\n`); fs.chmodSync(path.join(bin, n), 0o755); };
  w('proc/meminfo', 'MemTotal: 1000 kB\nMemAvailable: 400 kB\nSwapTotal: 100 kB\nSwapFree: 90 kB\n'); w('proc/net/route', 'Iface Destination Gateway\nens3 00000000 0101\n'); w('proc/sys/net/netfilter/nf_conntrack_count', '50\n'); w('proc/sys/net/netfilter/nf_conntrack_max', '1000\n');
  w('proc/77/cgroup', '0::/system.slice/docker-abc.scope\n'); w('sys/class/net/ens3/speed', '-1\n');
  const cpt = (n) => {
    w('proc/stat', `cpu ${100 * n} 0 0 ${800 * n} ${50 * n} 0 0 ${50 * n} 0 0\ncpu0 1\ncpu1 1\n`); w('proc/vmstat', `oom_kill ${n}\n`);
    for (const [k, v] of [['rx_bytes', 1e6 * n], ['tx_bytes', 2e6 * n], ['rx_packets', 1000 * n], ['tx_packets', 980 * n], ['rx_dropped', 20 * n], ['tx_dropped', 0], ['rx_errors', 0], ['tx_errors', 0]]) w(`sys/class/net/ens3/statistics/${k}`, `${v}\n`);
    for (const [k, v] of [['cpu.stat', `usage_usec ${1e6 * n}\n`], ['memory.current', '5000\n'], ['memory.stat', 'anon 1\ninactive_file 1000\n']]) w(`sys/fs/cgroup/system.slice/docker-abc.scope/${k}`, v);
    fs.writeFileSync(path.join(d, 'wazo'), `62 active channels\n31 active calls\n90 calls processed\n@@\n a/sip:x  auth  Registered (exp. 90s)\n b/sip:y  auth  Rejected\n\nObjects found: 2\n@@\n${ETATS}\n@@\n420\n8192\n@@\nUdp: InDatagrams RcvbufErrors SndbufErrors\nUdp: 5 ${7 * n} 0\n@@\nusage_usec ${2e6 * n}\n@@\n9000\ninactive_file 1000\n@@\nId=asterisk.service\nLoadState=loaded\nActiveState=active\nNRestarts=${n - 1}\n\nId=wazo-calld.service\nLoadState=loaded\nActiveState=failed\nNRestarts=0\n\nId=wazo-vieux.service\nLoadState=not-found\nActiveState=inactive\nNRestarts=0\n`);
  };
  exe('incus', `cat ${d}/wazo`); exe('docker', 'if [ "$1" = ps ]; then echo abc; echo def; else printf "backend running 77 0 -\\ndb running 78 0 unhealthy\\n"; fi'); exe('openssl', 'echo "notAfter=Jan  1 00:00:00 2099 GMT"');
  const run = () => { const r = spawnSync('python3', [path.join(__dirname, '../../deploy/telora-charge.py')], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TELORA_CHARGE: path.join(d, 'base'), TELORA_RACINE: root, TELORA_SITES: 'telora.test', TELORA_APP: '/opt/x' } }); assert.equal(r.status, 0, r.stderr); return JSON.parse(fs.readFileSync(path.join(d, 'base/etat/etat.json'), 'utf8')); };
  const back = (s) => { const p = path.join(d, 'base/avant.json'), a = JSON.parse(fs.readFileSync(p)); a.t -= s; fs.writeFileSync(p, JSON.stringify(a)); };
  return { d, cpt, run, back, exe };
}
test('hôte : machine, Wazo et Telora, avec les écarts depuis la minute d’avant', () => {
  const x = rig(); x.cpt(1); let e = x.run(); assert.equal(e.machine.cpu, undefined, 'premier passage : pas encore de débit'); assert.equal(e.machine.coeurs, 2);
  x.cpt(2); x.back(60); e = x.run(); const m = e.machine;
  assert.deepEqual([m.cpu, m.attente, m.vole, m.jetes, m.tues, m.mem, m.swap, m.suivi, m.debitMax], [15, 5, 5, 1, 1, 600 * 1024, 10 * 1024, 50, undefined]);
  assert.ok(Math.abs(m.rx - 8 / 60) < 0.01 && Math.abs(m.tx - 16 / 60) < 0.01);
  const w = e.wazo; assert.deepEqual([w.appels, w.trunks, w.trunksOk, w.fichiers, w.fichiersMax, w.udpPerdus, w.mem, w.relances, w.arretes, w.perte, w.gigue, w.mauvais], [31, 2, 1, 420, 8192, 7, 8000, 1, ['wazo-calld'], 2.5, 21.5, 50]);
  assert.ok(Math.abs(w.cpu - 2 / 60) < 0.005); assert.deepEqual([e.telora.mem, e.telora.arretes], [4000, ['db']]); assert.ok(e.certificat > 1000); assert.equal(e.sauvegarde, null);
  const cmds = fs.readFileSync(path.join(x.d, 'appels'), 'utf8'); assert.ok(!/synapse/i.test(cmds + JSON.stringify(e))); assert.ok(cmds.includes('--filter label=com.docker.compose.project.working_dir=/opt/x'));
});
test('hôte : Wazo ou Docker arrêtés, compteurs repartis de zéro', () => {
  const x = rig(); x.cpt(5); x.run(); x.exe('incus', 'exit 1'); x.exe('docker', 'exit 1'); x.cpt(1); x.back(60);
  const e = x.run(); assert.equal(e.wazo, null); assert.equal(e.telora, null); assert.equal(e.machine.cpu, undefined); assert.equal(e.machine.rx, undefined); assert.ok(e.machine.memTotal);
});

// ---------- calculs ----------
test('tranches : moyenne, plus haut, trous gardés, réunion', () => {
  let d = {}; for (const v of [10, 20, 60]) d = R.merge(d, { cpu: v, x: NaN }); assert.deepEqual(d, { cpu: [90, 3, 60] });
  const p = [0, 1, 6].map((i) => ({ at: new Date(i * R.SLOT), data: { cpu: [10 * (i + 1), 1, 10 * (i + 1)] } }));
  assert.deepEqual(R.series(p, 'cpu', 3_600_000), [[0, 15, 20], [3_600_000, 70, 70]]); assert.deepEqual(R.join(p.map((x) => x.data)), { cpu: [100, 3, 70] });
});
test('seuils : réglables, tenus dans la durée, sens inversé pour les certificats', () => {
  const m = R.metric('cpu'), c = R.metric('cert');
  assert.deepEqual([79, 80, 95].map((v) => R.level(m, v, 80)), ['ok', 'warn', 'bad']); assert.deepEqual([60, 20, 6].map((v) => R.level(c, v, 80)), ['ok', 'warn', 'bad']);
  assert.equal(R.level(R.metric('disk'), 93, 95), 'ok', 'limite réglée au-dessus du seuil grave');
  assert.equal(R.held(m, Array(9).fill(99), 80), null, 'pas assez longtemps'); assert.equal(R.held(m, [...Array(9).fill(99), 85], 80), 'warn'); assert.equal(R.held(m, [...Array(9).fill(99), 20], 80), null); assert.equal(R.held(m, [...Array(9).fill(99), undefined], 80), null);
});
test('disque : date de saturation seulement avec du recul et une vraie hausse', () => {
  const now = 1e12, mk = (n, f) => Array.from({ length: n }, (_, i) => { const v = f(n - i); return { at: new Date(now - (n - i) * DAY + 1), data: { disk: [v, 1, v] } }; });
  assert.deepEqual(R.daysTo(mk(5, (a) => 80 - a), 'disk', 95, now), { days: null, ready: false });
  const r = R.daysTo(mk(20, (a) => 80 - a), 'disk', 95, now); assert.ok(r.ready && r.days >= 15 && r.days <= 17, String(r.days));
  assert.equal(R.daysTo(mk(20, () => 50), 'disk', 95, now).days, null); assert.equal(R.daysTo(mk(20, () => 96), 'disk', 95, now).days, 0);
});
test('place restante : estimée tant que le serveur a peu vu, mesurée ensuite, le plus petit gagne', () => {
  const now = Date.now(), facts = { cores: 8, memTotal: 24 * 1024 ** 3, filesMax: 8192, ports: 10001, trackMax: 262144 };
  const vide = R.resources([], now, facts, { cpu: 10, mem: 30 }); const by = Object.fromEntries(vide.map((r) => [r.k, r]));
  assert.equal(by.cpu.src, 'estime'); assert.equal(by.mem.src, null); assert.equal(by.net.cap, null);
  const f = R.room(vide, 80, 10); assert.deepEqual(f, { phones: Math.floor((6.4 - 0.8) / 0.0012), by: 'cpu' });
  const vu = R.resources(F.history(60, now), now, facts, {}); const c = vu.find((r) => r.k === 'cpu'); assert.equal(c.src, 'mesure'); assert.ok(Math.abs(c.call - 0.018) < 0.001, String(c.call));
  assert.ok(Math.abs(vu.find((r) => r.k === 'files').call - 11.5) < 0.2);
  assert.equal(R.room(R.resources([], now, { ...facts, cores: 1 }, { cpu: 90 }), 80, 10).phones, 0, 'déjà au-dessus : zéro, jamais négatif');
  assert.equal(R.unitCost(F.history(60, now, { calls: 2 }), 'calls', 'wcpu', 10), null, 'trop peu d’appels pour mesurer');
  const j = R.fullIn(F.history(60, now), 200, now); assert.ok(j.ready && j.days > 80 && j.days < 120, String(j.days)); assert.equal(R.fullIn(F.history(5, now), 200, now).ready, false);
});

// ---------- service ----------
const make = (rows, n) => { const db = F.loadDb(rows), wz = F.loadWazo(n), s = new LoadService(db, wz); return { db, wz, s }; };
test('service : relevé, tranche complétée, vue et courbe, GC seulement', async () => {
  const h = F.hostDir(); h.set(F.host()); const x = make(F.history(20)); const n = x.db.m.size, now = Date.now();
  await x.s.tick(now); await x.s.tick(now + 1000); assert.ok(x.db.m.size <= n + 1); const row = x.db.m.get(R.slotOf(now)); assert.equal(row.data.calls.at(-1) >= 31, true); assert.equal(row.data.phones[2], 251);
  const v = await x.s.view(GC); assert.ok(v.fresh); assert.equal(v.metrics.find((m) => m.k === 'cpu').v, 21.4); assert.equal(v.metrics.find((m) => m.k === 'calls').v, 31); assert.ok(v.room.phones > 0); assert.equal(v.backup.days, null); assert.ok(v.disk.days > 0);
  const c = await x.s.curve(GC, 'calls', '7j'); assert.ok(c.points.length > 160); await assert.rejects(x.s.curve(GC, 'nope', '7j')); await assert.rejects(x.s.curve(GC, 'cpu', '__proto__'));
  for (const f of [() => x.s.view(PART), () => x.s.curve(PART, 'cpu', '24h')]) await assert.rejects(f(), (e) => e.getStatus() === 403);
});
test('service : sans mesures de l’hôte, la page le dit et rien n’est inventé', async () => {
  F.hostDir(); const x = make([]); x.wz.endpointStates = async () => new Map(); await x.s.tick();
  const v = await x.s.view(GC); assert.equal(v.fresh, false); assert.equal(v.metrics.find((m) => m.k === 'cpu').v, null); assert.equal(v.metrics.find((m) => m.k === 'phones').v, null); assert.equal(v.backup, null); assert.equal(v.room.by, 'ports');
});
test('service : au bout de 8 jours, une ligne par heure', async () => {
  F.hostDir(); const now = Date.now(), h = Math.floor((now - 9 * DAY) / 3_600_000) * 3_600_000;
  const x = make([...Array.from({ length: 6 }, (_, i) => ({ at: new Date(h + i * R.SLOT), data: { cpu: [i, 1, i] } })), { at: new Date(now - 101 * DAY), data: {} }]);
  await x.s.tick(now); assert.deepEqual(x.db.m.get(h).data, { cpu: [15, 6, 5] }); assert.equal(x.db.m.size, 2);
});
test('alertes : un seuil tenu prévient une fois, puis le retour ; un pic ne dit rien', async (t) => {
  S.remember('discord.infra', `https://discord.com/api/webhooks/123456789012345678/${'i'.repeat(68)}`); const out = [], real = globalThis.fetch;
  globalThis.fetch = async (_u, o) => { out.push(JSON.parse(o.body).content); return new Response(null, { status: 204 }); }; t.after(() => { globalThis.fetch = real; });
  const h = F.hostDir(), x = make([]); let now = Date.now(); const go = async (n, o) => { for (let i = 0; i < n; i++) { now += MIN; h.set({ ...F.host(o), vu: new Date(now).toISOString() }); await x.s.tick(now); } };
  await go(12); await go(3, { machine: { cpu: 99 } }); await go(3); assert.equal(out.length, 0, out.join());
  await go(12, { machine: { cpu: 88 } }); assert.equal(out.length, 1); assert.match(out[0], /CHARGE DU SERVEUR.*Processeur : 88 %/); await go(12); assert.equal(out.length, 2); assert.match(out[1], /RÉTABLIE.*Processeur/);
  x.wz.n = 100; await go(3); assert.equal(out.length, 3); assert.match(out[2], /Postes perdus/); x.wz.n = 251; await go(12);
  out.length = 0; await go(6, { wazo: { arretes: ['wazo-calld'], trunksOk: 4 } }); assert.match(out.join(), /Services arrêtés \(Wazo\) : 1/); assert.match(out.join(), /Trunks non enregistrés : 2/);
  await go(6); out.length = 0; for (let i = 0; i < 8; i++) { now += MIN; await x.s.tick(now); } assert.equal(out.length, 1); assert.match(out[0], /plus de nouvelles/); await go(1); assert.match(out[1], /de retour/);
});
test('temps de réponse : p95 et erreurs, remis à zéro à chaque relevé', () => {
  takeHttp(); for (let i = 0; i < 20; i++) { let end; httpTimer({}, { statusCode: i ? 200 : 502, once: (_e, f) => { end = f; } }, () => {}); end(); }
  const r = takeHttp(); assert.equal(r.n, 20); assert.equal(r.errors, 1); assert.ok(r.p95 >= 0); assert.equal(takeHttp().p95, null);
});
