// Réglages des postes : catalogue, contrôles, niveaux client et poste, application.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../dist/devices/phone-settings.js');
const { SettingsService } = require('../dist/devices/settings.service.js');
const { ClockService } = require('../dist/devices/clock.service.js');
const { DevicesService, cfgId } = require('../dist/devices/devices.service.js');
const { createProvd } = require('./fake-provd.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC' }, PART = { id: 'p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };
const A = 'a'.repeat(32);

function setup() {
  const f = createProvd(); const log = [];
  const rows = { c1: { id: 'c1', wazoTenantUuid: 'T1', meta: null }, c2: { id: 'c2', wazoTenantUuid: 'T2', meta: null } };
  const clients = { get: async (_u, id) => rows[id] };
  const sync = {}; const prisma = { deviceSync: { upsert: async ({ where, create, update }) => { sync[where.deviceId] = { ...(sync[where.deviceId] ?? create), ...update }; }, findUnique: async ({ where }) => sync[where.deviceId] ?? null, findMany: async () => Object.entries(sync).map(([deviceId, v]) => ({ deviceId, ...v })) }, client: { update: async ({ where, data }) => { rows[where.id].meta = data.meta; return rows[where.id]; }, findUnique: async ({ where }) => rows[where.id] ?? null, findMany: async () => Object.values(rows) } };
  const audit = { log: async (e) => log.push(e) };
  const clock = new ClockService(prisma, f.wazo, audit, clients);
  const s = new SettingsService(prisma, f.wazo, audit, clients, clock);
  const devices = new DevicesService(f.wazo, audit, { confirmCode: async () => undefined }, clients);
  return { f, log, rows, s, clock, devices };
}

test('contrôle des valeurs guidées', () => {
  assert.deepEqual(S.checkValues({ locale: 'en_US', vlan_enabled: '1', vlan_id: '20', y_backlight: '', sip_dtmf_mode: 'SIP-INFO' }),
    { locale: 'en_US', vlan_enabled: '1', vlan_id: '20', sip_dtmf_mode: 'SIP-INFO' }, 'valeur vide = héritée');
  assert.throws(() => S.checkValues({ inconnu: '1' }), /Réglage inconnu/);
  assert.throws(() => S.checkValues({ vlan_id: '5000' }), /1 à 4094/);
  assert.throws(() => S.checkValues({ vlan_id: '1e3' }), /1 à 4094/);
  assert.throws(() => S.checkValues({ locale: 'xx' }), /non proposée/);
  assert.throws(() => S.checkValues({ vlan_enabled: 'oui' }), /oui ou non/);
  assert.throws(() => S.checkValues({ syslog_ip: 'a b' }), /adresse IP/);
  assert.equal(S.checkValues({ syslog_ip: 'log.appgcd.fr' }).syslog_ip, 'log.appgcd.fr');
  assert.throws(() => S.checkEffective({ vlan_enabled: '1' }), /numéro de VLAN/);
  assert.throws(() => S.checkEffective({ syslog_enabled: '1' }), /serveur syslog/);
});

test('paramètres bruts Yealink : liberté, sauf ce qui détournerait le poste', () => {
  assert.deepEqual(S.checkRaw([{ k: 'features.redial_tone', v: '1' }, { k: '', v: '' }]), [{ k: 'features.redial_tone', v: '1' }]);
  for (const k of ['account.1.sip_server.1.address', 'static.auto_provision.server.url', 'static.firmware.url', 'security.user_password', 'Account.1.password', 'action_url.setup_completed', 'local_time.time_zone', 'static.trusted_certificates.url'])
    assert.throws(() => S.checkRaw([{ k, v: 'x' }]), /interdit/, k);
  assert.throws(() => S.checkRaw([{ k: 'a b', v: '1' }]), /lettres/);
  assert.throws(() => S.checkRaw([{ k: 'phone_setting.x', v: 'a\nstatic.auto_provision.server.url = http://pirate' }]), /retour à la ligne/);
  assert.throws(() => S.checkRaw([{ k: 'x.y', v: '1' }, { k: 'X.Y', v: '2' }]), /double/);
  assert.throws(() => S.checkRaw(Array.from({ length: 81 }, (_, i) => ({ k: `k.${i}`, v: '1' }))), /80 au plus/);
});

test('niveaux : clés standards, lignes Yealink, relecture', () => {
  const raw = { admin_password: 'secret', locale: 'fr_FR', XX_timezone: 'local_time.time_zone = +1' };
  const out = S.applyLevel(raw, 'device', { vlan_enabled: '1', vlan_id: '20', y_call_waiting: '0', y_ring: 'Ring3.wav' }, [{ k: 'features.redial_tone', v: '1' }]);
  assert.equal(out.admin_password, 'secret', 'mot de passe intact'); assert.equal(out.XX_timezone, raw.XX_timezone, 'heure intacte');
  assert.equal(out.locale, undefined, 'ancienne langue posée automatiquement retirée');
  assert.equal(out.vlan_enabled, true); assert.equal(out.vlan_id, 20);
  assert.equal(out.X_telora_extra, 'call_waiting.enable = 0\nphone_setting.ring_type = Ring3.wav\nfeatures.redial_tone = 1');
  assert.deepEqual(S.readLevel(out), { set: { vlan_enabled: '1', vlan_id: '20', y_call_waiting: '0', y_ring: 'Ring3.wav' }, raw: [{ k: 'features.redial_tone', v: '1' }] });
  const cli = S.applyLevel({}, 'client', { locale: 'en_US' }, []);
  assert.equal(cli.X_telora_extra_client, undefined); assert.equal(cli.locale, 'en_US');
  const back = S.applyLevel(out, 'device', {}, []);
  assert.deepEqual(Object.keys(back).sort(), ['XX_timezone', 'admin_password'], 'tout retirer revient à hériter du client');
  assert.deepEqual(S.diff({ set: { locale: 'fr_FR' }, raw: [] }, { set: {}, raw: [{ k: 'a.b', v: '1' }] }), { 'Langue du poste': ['fr_FR', 'hérité'], 'a.b': ['absent', '1'] });
});

test('réglages du client : GC seulement, configuration commune et rattachement des postes', async () => {
  const { s, f, rows, log } = setup();
  await assert.rejects(s.client(PART, 'c1'), /Réservé/);
  const r0 = await s.client(GC, 'c1');
  assert.deepEqual(r0.set, S.DEFAULT_SET, 'valeurs par défaut (français, France)'); assert.equal(f.configs['telora-cli-T1'].parent_ids[0], 'defaultconfigdevice');
  // Ancien poste : configuration propre avec la langue posée par l'ancienne version.
  f.configs[cfgId(A)] = { id: cfgId(A), X_type: 'device', parent_ids: ['defaultconfigdevice'], raw_config: { admin_password: 'AAAAbbbbCCCCdddd', locale: 'fr_FR' } };
  f.devices[0].template_id = cfgId(A);
  const r = await s.saveClient(GC, 'c1', { set: { locale: 'en_US', y_call_waiting: '0' }, raw: [{ k: 'features.redial_tone', v: '1' }], apply: 'night' }, '1.2.3.4');
  const cli = f.configs['telora-cli-T1'].raw_config;
  assert.equal(cli.locale, 'en_US'); assert.equal(cli.X_telora_extra_client, 'call_waiting.enable = 0\nfeatures.redial_tone = 1');
  const own = f.configs[cfgId(A)];
  assert.deepEqual(own.parent_ids, ['telora-cli-T1'], 'le poste hérite du client'); assert.equal(own.raw_config.locale, undefined, 'la langue du client n’est plus masquée');
  assert.equal(own.raw_config.admin_password, 'AAAAbbbbCCCCdddd'); assert.ok(own.raw_config.XX_timezone, 'heure posée');
  assert.equal(f.syncs.length, 0, 'cette nuit : aucun redémarrage en journée'); assert.deepEqual(rows.c1.meta.pendingSync, ['*']);
  assert.equal(r.pending, true); assert.equal(r.postes, 1);
  assert.equal(f.devices[1].template_id, 'defaultconfigdevice', 'le poste d’un autre client n’est pas touché');
  const e = log.find((l) => l.action === 'Réglages des postes du client modifiés');
  assert.deepEqual(e.after.changements['Langue du poste'], ['fr_FR', 'en_US']); assert.equal(e.ip, '1.2.3.4');
  await assert.rejects(s.saveClient(GC, 'c1', { set: { vlan_enabled: '1' }, apply: 'now' }, ''), /numéro de VLAN/);
  await assert.rejects(s.saveClient(GC, 'c1', { raw: [{ k: 'account.1.password', v: 'x' }], apply: 'now' }, ''), /interdit/);
});

test('nuit : les postes en attente relisent leur configuration, puis la liste est vidée', async () => {
  const { s, f, rows, clock, log } = setup();
  await s.saveClient(GC, 'c1', { set: { locale: 'de_DE' }, apply: 'night' }, '');
  assert.equal(await clock.pending(rows.c1), 1);
  assert.ok(f.syncs.includes(A)); assert.equal(rows.c1.meta.pendingSync, undefined);
  assert.ok(log.some((l) => l.action === 'Réglages des postes envoyés (nuit)'));
  assert.equal(await clock.pending(rows.c1), 0, 'rien à refaire');
});

test('nuit : un poste en échec reste en attente, les autres non, et rien d’enregistré entre-temps n’est perdu', async () => {
  const { s, f, rows, clock, log } = setup(); const C = 'c'.repeat(32), NEW = 'e'.repeat(32);
  f.devices.push({ ...f.devices[0], id: C, mac: '24:9a:d8:00:00:02' });
  await s.saveClient(GC, 'c1', { set: { locale: 'de_DE' }, apply: 'night' }, '');
  const photo = { ...rows.c1 }, get = f.wazo.get; let down = true;
  f.wazo.get = async function (p, t) {
    if (down && p.endsWith(`${C}/synchronize`)) { rows.c1.meta = { ...rows.c1.meta, timezone: 'Indian/Reunion', pendingSync: ['*', NEW] }; throw new Error('503'); }
    return get.call(this, p, t);
  };
  assert.equal(await clock.pending(photo), 1);
  assert.deepEqual(rows.c1.meta.pendingSync, [NEW, C], 'le poste en échec et celui ajouté pendant la nuit'); assert.equal(rows.c1.meta.timezone, 'Indian/Reunion');
  const e = log.at(-1); assert.equal(e.ok, false); assert.equal(e.target, '1 poste(s), 1 en échec à renvoyer la nuit suivante'); assert.deepEqual(e.after, { envoyes: 1, echecs: 1, postes: ['24:9a:d8:00:00:02'] });
  // Nuit suivante : seul ce poste est renvoyé ; NEW n'est plus chez ce client, il sort de la liste.
  down = false; f.syncs.length = 0;
  assert.equal(await clock.pending(rows.c1), 1); assert.deepEqual(f.syncs, [C]); assert.equal(rows.c1.meta.pendingSync, undefined);
});

test('réglages d’un poste : surcharge, héritage, maintenant, mot de passe toujours lisible', async () => {
  const { s, f, devices } = setup();
  await s.saveClient(GC, 'c1', { set: { locale: 'fr_FR', vlan_enabled: '1', vlan_id: '20' }, apply: 'night' }, '');
  const r = await s.saveDevice(GC, 'c1', A, { set: { vlan_id: '30', y_auto_answer: '1' }, raw: [], apply: 'now' }, '');
  assert.equal(r.sent, true); assert.ok(f.syncs.includes(A));
  assert.deepEqual(r.own.set, { vlan_id: '30', y_auto_answer: '1' }); assert.equal(r.client.set.vlan_id, '20');
  const own = f.configs[cfgId(A)].raw_config;
  assert.equal(own.vlan_id, 30); assert.equal(own.vlan_enabled, undefined, 'hérité du client'); assert.equal(own.X_telora_extra, 'account.1.auto_answer = 1');
  assert.equal(r.brand, 'yealink'); assert.equal(r.model, 'Yealink T46S');
  await assert.rejects(s.saveDevice(GC, 'c1', 'b'.repeat(32), { set: {}, apply: 'now' }, ''), /introuvable/, 'poste d’un autre client');
  await assert.rejects(s.saveDevice(GC, 'c1', A, { set: { vlan_enabled: '0', vlan_id: '' }, raw: [{ k: 'static.auto_provision.server.url', v: 'http://x' }], apply: 'now' }, ''), /interdit/);
  // Le mot de passe commun se retrouve à travers la chaîne poste, client, Wazo.
  const pw = await devices.reveal(GC, 'c1', A, '123456', '');
  assert.equal(pw.password, 'CommunCommun1234'); assert.equal(pw.shared, true);
});

test('remplacer un poste : ses réglages propres suivent', async () => {
  const { s, f, devices } = setup();
  await s.saveDevice(GC, 'c1', A, { set: { locale: 'it_IT' }, raw: [{ k: 'features.redial_tone', v: '1' }], apply: 'night' }, '');
  const r = await devices.replace(GC, 'c1', A, { mac: '80:5e:c0:aa:bb:cc', removeOld: true }, '');
  const neo = f.configs[cfgId(r.id)].raw_config;
  assert.equal(neo.locale, 'it_IT'); assert.equal(neo.X_telora_extra, 'features.redial_tone = 1'); assert.deepEqual(f.configs[cfgId(r.id)].parent_ids, ['telora-cli-T1']);
});

test('réglages rangés par famille : fixe ou sans fil', () => {
  const g = require('../dist/devices/phone-settings.js').catalog().groups; const f = g.flatMap((x) => x.f); const fam = (k) => f.find((x) => x.k === k).fam;
  assert.equal(fam('vlan_pc_port_id'), 'fixe'); assert.equal(fam('y_transfer'), 'fixe'); assert.equal(fam('y_backlight'), 'fixe');
  assert.equal(fam('locale'), undefined); assert.equal(fam('vlan_id'), undefined);
  assert.equal(fam('y_hs_battery'), 'sansfil'); assert.equal(g.find((x) => x.k === 'ycomb').fam, 'sansfil');
});

test('réglages des combinés : la borne est autorisée à les transmettre', () => {
  const { yealinkLines } = require('../dist/devices/phone-settings.js');
  assert.equal(yealinkLines({ y_hs_keys: '0' }, []), 'auto_provision.handset_configured.enable = 1\ncustom.handset.keypad_tone.enable = 0');
  assert.ok(!yealinkLines({ y_backlight: '30' }, []).includes('handset_configured'), 'rien de plus sur un téléphone fixe');
});

test('sonneries Telora : fichier au bon format, téléchargé par le poste, Onde par défaut', async () => {
  const fs = require('node:fs'), path = require('node:path');
  const { TELORA_RINGS } = require('../dist/devices/ringtones.js');
  const dir = path.join(__dirname, '../../frontend/public/sonneries');
  assert.deepEqual(fs.readdirSync(dir).sort(), TELORA_RINGS.map(([f]) => f).sort(), 'chaque choix a son fichier');
  for (const [f] of TELORA_RINGS) {
    const b = fs.readFileSync(path.join(dir, f)); const i = b.indexOf('fmt ');
    assert.ok(b.length <= 100 * 1024, `${f} : 100 Ko au plus`);
    assert.deepEqual([b.readUInt16LE(i + 8), b.readUInt16LE(i + 10), b.readUInt32LE(i + 12)], [7, 1, 8000], `${f} : PCMU, mono, 8 kHz`);
    assert.deepEqual(S.checkValues({ y_ring: f }), { y_ring: f });
  }
  assert.equal(S.yealinkLines({ y_ring: 'Telora-Onde.wav' }, []), 'ringtone.url = https://prov.appgcd.fr/sonneries/Telora-Onde.wav\nphone_setting.ring_type = Telora-Onde.wav');
  assert.equal(S.yealinkLines({ y_ring: 'Ring2.wav' }, []), 'phone_setting.ring_type = Ring2.wav', 'sonnerie Yealink : rien à télécharger');
  assert.equal(S.DEFAULT_SET.y_ring, 'Telora-Onde.wav');
  assert.throws(() => S.checkValues({ y_ring: 'Telora-Pirate.wav' }), /non proposée/);
});

test('sonnerie : Onde chez un nouveau client, rien ne change chez un ancien', async () => {
  const { ensureClientCfg } = require('../dist/devices/provd-chain.js');
  const cfg = {}; const w = { provd: async (m, p, b) => { if (m === 'GET') { const c = cfg[p.split('/').pop()]; if (!c) throw new Error('404'); return { config: c }; } cfg[b.config.id] = b.config; } };
  await ensureClientCfg(w, 'neuf');
  assert.match(cfg['telora-cli-neuf'].raw_config.X_telora_extra_client, /ring_type = Telora-Onde\.wav/);
  cfg['telora-cli-vieux'] = { id: 'telora-cli-vieux', raw_config: { locale: 'fr_FR' } };
  await ensureClientCfg(w, 'vieux');
  assert.doesNotMatch(cfg['telora-cli-vieux'].raw_config.X_telora_extra_client, /ring/);
  assert.match(cfg['telora-cli-vieux'].raw_config.X_telora_extra_client, /voice\.tone\.country = France/);
});
