// Heure des postes : fuseau par client, réglages par marque, rattrapage et tâche de nuit.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../dist/devices/clock.js');
const { ClockService } = require('../dist/devices/clock.service.js');
const { DevicesService, cfgId } = require('../dist/devices/devices.service.js');
const { createProvd } = require('./fake-provd.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC' };
const A = 'a'.repeat(32);
const PARIS = C.zoneById('Europe/Paris');

function setup() {
  const f = createProvd(); const log = [];
  const rows = { c1: { id: 'c1', wazoTenantUuid: 'T1', meta: null }, c2: { id: 'c2', wazoTenantUuid: 'T2', meta: { timezone: 'America/Martinique', sites: ['x'] } } };
  const clients = { get: async (_u, id) => rows[id] };
  const prisma = { client: {
    update: async ({ where, data }) => { rows[where.id].meta = data.meta; return rows[where.id]; },
    findMany: async () => Object.values(rows), findUnique: async ({ where }) => rows[where.id],
  } };
  const audit = { log: async (e) => log.push(e) };
  const clock = new ClockService(prisma, f.wazo, audit, clients);
  const auth = { confirmCode: async () => undefined };
  const devices = new DevicesService(f.wazo, audit, auth, clients);
  return { f, log, rows, clock, devices };
}

// Décalage UTC réel d'un fuseau à un instant, d'après la base tz de Node.
function offsetAt(zone, d) {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(d).find((p) => p.type === 'timeZoneName').value;
  const m = s.match(/GMT([+-]\d+)?(?::(\d+))?/); return m[1] ? Number(m[1]) + Math.sign(Number(m[1])) * Number(m[2] ?? 0) / 60 : 0;
}
// n-ième dimanche du mois (5 = dernier).
function sunday(y, m, w) {
  const days = []; for (let d = 1; d <= 31; d++) { const x = new Date(Date.UTC(y, m - 1, d)); if (x.getUTCMonth() === m - 1 && x.getUTCDay() === 0) days.push(d); }
  return w === 5 ? days[days.length - 1] : days[w - 1];
}

test('la table des fuseaux correspond à la base tz, toutes les années', () => {
  for (const z of C.ZONES) {
    for (let y = 2026; y <= 2040; y++) {
      const winterRef = z.dst && z.dst.start.m < z.dst.end.m ? Date.UTC(y, 0, 15, 12) : Date.UTC(y, 6, 15, 12);
      assert.equal(offsetAt(z.id, new Date(winterRef)), z.off, `${z.id} ${y} : décalage d'hiver`);
      // Jours où l'heure change, vus à midi UTC.
      const changes = [];
      for (let t = Date.UTC(y, 0, 1, 12); t < Date.UTC(y + 1, 0, 1, 12); t += 86400_000) {
        if (offsetAt(z.id, new Date(t)) !== offsetAt(z.id, new Date(t - 86400_000))) { const d = new Date(t); changes.push([d.getUTCMonth() + 1, d.getUTCDate()]); }
      }
      if (!z.dst) { assert.deepEqual(changes, [], `${z.id} ${y} : pas d'heure d'été`); continue; }
      assert.deepEqual(changes, [[z.dst.start.m, sunday(y, z.dst.start.m, z.dst.start.w)], [z.dst.end.m, sunday(y, z.dst.end.m, z.dst.end.w)]], `${z.id} ${y} : dates du changement d'heure`);
    }
  }
});

test('réglages par marque', () => {
  const y = C.clockRaw(PARIS, { vendor: 'Yealink', plugin: 'wazo-yealink-v86' });
  assert.equal(y.timezone, undefined, 'Yealink : pas de timezone générique, sinon le greffon remet sa règle de l’année');
  assert.equal(y.XX_timezone, ['local_time.time_zone = +1', 'local_time.time_zone_name = France(Paris)', 'local_time.summer_time = 1', 'local_time.dst_time_type = 1',
    'local_time.start_time = 3/5/7/2', 'local_time.end_time = 10/5/7/3', 'local_time.offset_time = 60'].join('\n'));
  assert.deepEqual({ ntp_enabled: y.ntp_enabled, ntp_ip: y.ntp_ip }, { ntp_enabled: true, ntp_ip: 'fr.pool.ntp.org' });
  assert.equal(y.locale, undefined, 'la langue se règle dans Réglages des postes, plus avec l’heure');
  assert.equal(C.clockRaw(C.zoneById('America/Martinique'), { vendor: 'Yealink' }).XX_timezone, 'local_time.time_zone = -4\nlocal_time.summer_time = 0');

  const f = C.clockRaw(PARIS, { vendor: 'Fanvil', plugin: 'wazo-fanvil-serie-x' });
  assert.equal(f.timezone, undefined);
  assert.deepEqual(f.XX_timezone, { time_zone: 4, time_zone_name: 'UTC+1', enable_dst: true, dst_min_offset: 60,
    dst_start: { month: 3, hour: 2, dst_wday: 6, dst_week: -1 }, dst_end: { month: 10, hour: 3, dst_wday: 6, dst_week: -1 } });
  assert.deepEqual(C.clockRaw(C.zoneById('Indian/Reunion'), { vendor: 'Fanvil' }).XX_timezone, { time_zone: 16, time_zone_name: 'UTC+4', enable_dst: false });
  assert.equal(C.clockRaw(PARIS, { vendor: 'Fanvil', plugin: 'wazo-fanvil-2.3' }).timezone, 'Europe/Paris', 'anciens Fanvil : le greffon traduit');

  const g = C.clockRaw(C.zoneById('Europe/Brussels'), { vendor: 'Grandstream', plugin: 'wazo-grandstream-1.0.8.9' });
  assert.equal(g.timezone, 'Europe/Brussels'); assert.equal(g.XX_timezone, 'CET-1CEST-2,M3.5.0/02:00:00,M10.5.0/03:00:00');
  assert.ok(C.ZONES.every((z) => /^[A-Za-z0-9,.:/+-]+$/.test(z.posix)), 'règle Grandstream sans caractère à échapper dans le XML');

  assert.deepEqual(C.clockRaw(PARIS, {}), { ntp_enabled: true, ntp_ip: 'fr.pool.ntp.org', timezone: 'Europe/Paris' }, 'marque inconnue : paramètre générique');
});

test('serveur NTP réglable, valeur douteuse ignorée', () => {
  process.env.TELORA_NTP_SERVER = 'ntp.appgcd.fr'; assert.equal(C.ntpServer(), 'ntp.appgcd.fr');
  process.env.TELORA_NTP_SERVER = 'x; rm -rf /'; assert.equal(C.ntpServer(), 'fr.pool.ntp.org');
  delete process.env.TELORA_NTP_SERVER;
});

test('fuseau du client : défaut Paris, liste fermée', () => {
  assert.equal(C.zoneOf(null).id, 'Europe/Paris'); assert.equal(C.zoneOf({ timezone: 'Mars/Olympus' }).id, 'Europe/Paris');
  assert.equal(C.zoneOf({ timezone: 'Indian/Reunion' }).l, 'La Réunion');
});

test('les réglages d’heure remplacent les anciens sans toucher au mot de passe', () => {
  const raw = { admin_password: 'Secret', timezone: 'Europe/Paris', XX_timezone: 'vieux' };
  const want = C.clockRaw(PARIS, { vendor: 'Yealink' });
  const out = C.withClock(raw, want);
  assert.equal(out.admin_password, 'Secret'); assert.equal(out.timezone, undefined); assert.equal(out.XX_timezone, want.XX_timezone);
  assert.ok(C.sameClock(out, want)); assert.ok(!C.sameClock(raw, want));
  assert.ok(C.sameClock({ ...want, XX_timezone: { ...C.fanvilTz(PARIS) } }, { ...want, XX_timezone: C.fanvilTz(PARIS) }), 'comparaison indépendante de l’ordre des clés');
});

test('ancien poste sans configuration propre : l’heure est posée, le mot de passe ne change pas', async () => {
  const { f, clock, devices } = setup();
  const d = f.devices[0];
  assert.equal(await clock.applyDevice('T1', PARIS, d), 'written');
  const cfg = f.configs[cfgId(A)];
  assert.equal(d.template_id, cfgId(A)); assert.deepEqual(cfg.parent_ids, ['telora-cli-T1']);
  assert.deepEqual(f.configs['telora-cli-T1'].parent_ids, ['defaultconfigdevice'], 'la configuration du client hérite de Wazo');
  assert.equal(cfg.raw_config.admin_password, undefined); assert.match(cfg.raw_config.XX_timezone, /time_zone = \+1/);
  assert.equal(await clock.applyDevice('T1', PARIS, d), 'same', 'rien à réécrire la deuxième fois');
  assert.deepEqual(await devices.access(GC, 'c1', A), { secured: false, username: 'admin' });
  const r = await devices.reveal(GC, 'c1', A, '123456', '');
  assert.equal(r.password, 'CommunCommun1234'); assert.equal(r.shared, true);
  // Puis un mot de passe propre : l'heure reste.
  await devices.secure(GC, 'c1', A, '');
  assert.match(f.configs[cfgId(A)].raw_config.admin_password, /^[A-Za-z2-9]{16}$/);
  assert.equal(await clock.applyDevice('T1', PARIS, d), 'same');
  assert.equal((await devices.access(GC, 'c1', A)).secured, true);
});

test('un poste préparé ou attribué reçoit tout de suite l’heure de son client', async () => {
  const { f, devices, rows } = setup();
  rows.c1.meta = { timezone: 'Indian/Reunion' };
  await devices.secure(GC, 'c1', A, '');
  assert.equal(f.configs[cfgId(A)].raw_config.XX_timezone, 'local_time.time_zone = +4\nlocal_time.summer_time = 0');
  assert.equal(f.configs[cfgId(A)].raw_config.ntp_ip, 'fr.pool.ntp.org');
});

test('bouton : tous les postes du client remis à l’heure, resynchronisés et tracés', async () => {
  const { f, clock, log } = setup();
  const r = await clock.applyClient(GC, 'c1', '1.2.3.4');
  assert.deepEqual(r, { zone: 'Europe/Paris', postes: 1, corriges: 1, dejaBons: 0, echecs: 0 });
  assert.deepEqual(f.syncs, [A], 'seulement les postes du client');
  assert.equal(f.devices[1].template_id, 'defaultconfigdevice', 'le poste d’un autre client n’est pas touché');
  assert.equal(log.at(-1).action, 'Heure des postes appliquée'); assert.equal(log.at(-1).clientId, 'c1');
  const again = await clock.applyClient(GC, 'c1', '');
  assert.equal(again.dejaBons, 1); assert.equal(f.syncs.length, 2, 'le bouton resynchronise même un poste déjà bon');
});

test('changer le fuseau d’un client : validé, gardé, appliqué', async () => {
  const { f, clock, rows, log } = setup();
  await assert.rejects(clock.setZone(GC, 'c2', 'Europe/London', ''), (e) => e.getStatus() === 400);
  await clock.setZone(GC, 'c2', 'Europe/Zurich', '');
  assert.deepEqual(rows.c2.meta, { timezone: 'Europe/Zurich', sites: ['x'] }, 'le reste de meta est gardé');
  assert.ok(log.some((l) => l.action === 'Fuseau horaire des postes changé' && l.before.fuseau === 'America/Martinique'));
  assert.match(f.configs[cfgId('b'.repeat(32))].raw_config.XX_timezone, /time_zone = \+1/);
  const s = await clock.summary(GC, 'c2');
  assert.equal(s.zone, 'Europe/Zurich'); assert.equal(s.zones.length, C.ZONES.length);
});

test('fiche du poste : fuseau voulu et s’il est posé', async () => {
  const { clock } = setup();
  let d = await clock.device(GC, 'c1', A);
  assert.equal(d.applied, false); assert.equal(d.utc, 'UTC+1'); assert.match(d.dst, /dernier dimanche de mars au dernier dimanche d’octobre/); assert.match(d.how, /Yealink/);
  await clock.applyClient(GC, 'c1', '');
  d = await clock.device(GC, 'c1', A); assert.equal(d.applied, true);
  await assert.rejects(clock.device(GC, 'c1', 'b'.repeat(32)), (e) => e.getStatus() === 404);
});

test('tâche de nuit : vers 3 h à Paris, une fois, seulement les postes à corriger', async () => {
  const { f, clock, log } = setup();
  assert.equal(await clock.nightly(new Date('2026-12-15T10:00:00Z')), null, 'jamais en journée');
  assert.equal(f.syncs.length, 0);
  assert.equal(await clock.nightly(new Date('2026-12-15T02:05:00Z')), 2, '3 h 05 à Paris : deux postes corrigés (deux clients)');
  assert.deepEqual(f.syncs.sort(), [A, 'b'.repeat(32)]);
  assert.ok(log.every((l) => l.actorName === 'Telora (automatique)'));
  assert.equal(await clock.nightly(new Date('2026-12-15T02:15:00Z')), null, 'une seule fois par nuit');
  assert.equal(await clock.nightly(new Date('2026-12-16T02:05:00Z')), 0, 'la nuit suivante, rien à corriger');
  assert.equal(f.syncs.length, 2, 'aucune resynchronisation inutile');
});

test('un poste qui ne relit pas son heure est compté en échec, puis renvoyé la nuit suivante', async () => {
  const { f, clock, log, rows } = setup(); const B = 'b'.repeat(32);
  const call = f.wazo.call, get = f.wazo.get; let down = true, tries = 0;
  const cut = (p) => { if (down && p.endsWith(`${B}/synchronize`)) { tries++; throw new Error('503'); } };
  f.wazo.call = async (m, p, o) => { cut(p); return call.call(f.wazo, m, p, o); };
  f.wazo.get = async (p, t) => { cut(p); return get.call(f.wazo, p, t); };
  assert.equal(await clock.nightly(new Date('2026-12-15T02:05:00Z')), 1, 'seul le poste qui a relu est compté corrigé');
  const l = log.find((x) => x.clientId === 'c2' && x.action === 'Heure des postes corrigée (nuit)');
  assert.equal(l.ok, false); assert.deepEqual(l.after, { postes: 1, corriges: 0, dejaBons: 0, echecs: 1 });
  assert.equal(tries, 2, 'un second essai la même nuit');
  assert.deepEqual(rows.c2.meta, { timezone: 'America/Martinique', sites: ['x'], pendingSync: [B] });
  assert.deepEqual(f.syncs, [A]);
  down = false;
  await clock.nightly(new Date('2026-12-16T02:05:00Z'));
  assert.deepEqual(f.syncs, [A, B], 'renvoyé la nuit suivante, l’autre poste n’est pas dérangé');
  assert.equal(rows.c2.meta.pendingSync, undefined);
  await clock.nightly(new Date('2026-12-17T02:05:00Z')); assert.equal(f.syncs.length, 2);
});

test('remise à l’heure demandée : l’échec est annoncé et le poste attend la nuit', async () => {
  const { f, clock, rows } = setup(); const get = f.wazo.get;
  f.wazo.get = async (p, t) => { if (p.endsWith('/synchronize')) throw new Error('503'); return get.call(f.wazo, p, t); };
  assert.deepEqual(await clock.applyClient(GC, 'c1', ''), { zone: 'Europe/Paris', postes: 1, corriges: 0, dejaBons: 0, echecs: 1 });
  assert.deepEqual(rows.c1.meta.pendingSync, [A]);
});
