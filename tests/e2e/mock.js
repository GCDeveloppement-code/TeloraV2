// API Telora de test pour la CI : la configuration des services est simulée, les
// écrans d'exploitation passent par le VRAI OpsService (backend/dist) branché sur
// un faux Wazo. Ports : 3001 (API), 3002 (mandataire vers Next sur 3000).
// KIND=PARTNER pour se connecter en partenaire.
const http = require('http');
process.env.APP_ORIGIN = process.env.APP_ORIGIN || 'http://localhost:3002';
const path = require('path');
const B = path.join(__dirname, '../../backend');
require(require.resolve('reflect-metadata', { paths: [B] }));
const { OpsService } = require(path.join(B, 'dist/ops/ops.service.js'));
const { ForwardsService } = require(path.join(B, 'dist/ops/forwards.service.js'));
const W = require(path.join(B, 'test/fake-wazo.js')).createWazo();
const FW = { T: require(path.join(B, 'test/fake-wazo.js')).T, postes: W.postes };
const fw = W.wazo; let cmeta = {};
const { AccountsService } = require(path.join(B, 'dist/accounts/accounts.service.js'));
const { AuthService } = require(path.join(B, 'dist/auth/auth.service.js'));
const adb = require(path.join(B, 'test/fake-db.js')).fakeDb();
const auditLog = { log: async (e) => audit.unshift({ id: String(Date.now() + Math.random()), at: new Date().toISOString(), actorName: e.actorName, action: e.action, target: e.target, ok: e.ok ?? true }) };
const { PhonebookService } = require(path.join(B, 'dist/phonebook/phonebook.service.js'));
const FDIRD = require(path.join(B, 'test/fake-dird.js')).createDird();
const books = new PhonebookService(FDIRD.wazo, auditLog, { get: async () => ({ id: '11111111-1111-4111-8111-111111111111', wazoTenantUuid: 'T-arcades' }) });
const { DevicesService } = require(path.join(B, 'dist/devices/devices.service.js'));
const FPV = require(path.join(B, 'test/fake-provd.js')).createProvd();
for (const p of FW.postes()) if (p.deviceId) FPV.devices.push({ id: p.deviceId, mac: p.mac, vendor: 'Yealink', model: p.model, template_id: 'defaultconfigdevice', tenant: 'T1' });
FPV.lines.push(...FW.postes().map((p) => ({ id: p.lineId, tenant: 'T1', device_id: p.deviceId, extensions: [{ exten: p.ext }], users: [{ firstname: p.who, lastname: '' }] })));
// Une borne DECT et ses deux combinés, à côté des téléphones fixes : l'un des deux n'est pas enregistré.
const BORNE = 'e'.repeat(32);
const DECT = [['Atelier', '120', 'ok'], ['Livraison', '121', 'off']].map(([who, ext, st], i) => ({ lineId: 31 + i, deviceId: BORNE, fam: 'sansfil', ext, who, userUuid: `0000003${i}-aaaa-4aaa-8aaa-00000000003${i}`, model: 'Yealink W70B', mac: '80:5E:C0:00:0D:70', ip: '10.0.0.70', st, detail: st === 'ok' ? 'Enregistré' : 'Non enregistré', borne: { pos: i + 1, used: 2, max: 10 } }));
FPV.devices.push({ id: BORNE, mac: '80:5e:c0:00:0d:70', vendor: 'Yealink', model: 'W70B', template_id: 'defaultconfigdevice', tenant: 'T1', status: 'configured' });
FPV.lines.push(...DECT.map((p) => ({ id: p.lineId, tenant: 'T1', device_id: BORNE, position: p.borne.pos, extensions: [{ exten: p.ext }], users: [{ firstname: p.who, lastname: '' }] })));
const devs = new DevicesService(FPV.wazo, auditLog, { confirmCode: async (_u, code) => { if (code !== '123456') throw Object.assign(new Error('Code incorrect'), { getStatus: () => 403 }); } }, { get: async () => ({ id: 'c1', wazoTenantUuid: 'T1' }) });
// Heure des postes : le vrai ClockService sur le même faux provd.
const { ClockService } = require(path.join(B, 'dist/devices/clock.service.js'));
const crow = { id: 'c1', wazoTenantUuid: 'T1', meta: null };
const clock = new ClockService({ client: { update: async ({ data }) => { crow.meta = data.meta; return crow; }, findMany: async () => [crow] } }, FPV.wazo, auditLog, { get: async () => crow });
// Réglages des postes : le vrai SettingsService sur le même faux provd.
const { SettingsService } = require(path.join(B, 'dist/devices/settings.service.js'));
// États de synchro des postes gardés en mémoire (table DeviceSync en vrai).
const dsync = new Map();
const deviceSync = {
  upsert: async ({ where, create, update }) => { const v = { ...(dsync.get(where.deviceId) ?? create), ...update }; dsync.set(where.deviceId, v); return v; },
  findUnique: async ({ where }) => dsync.get(where.deviceId) ?? null,
  findMany: async ({ where } = {}) => [...dsync.values()].filter((d) => !where?.clientId || d.clientId === where.clientId),
};
const psets = new SettingsService({ client: { update: async ({ data }) => { crow.meta = data.meta; return crow; }, findMany: async () => [crow] }, deviceSync }, FPV.wazo, auditLog, { get: async () => crow }, clock);
// Page Admin : les vrais services de réglages sur une base et un Wazo général en mémoire.
process.env.TELORA_SECRET_KEY = process.env.TELORA_SECRET_KEY || Buffer.alloc(32, 7).toString('base64');
const { AdminService } = require(path.join(B, 'dist/settings/admin.service.js'));
const { WazoAdminService } = require(path.join(B, 'dist/settings/wazo-admin.service.js'));
const { WazoUpdateService } = require(path.join(B, 'dist/settings/wazo-update.service.js'));
const { callDefaults, movedHolidays } = require(path.join(B, 'dist/config/call-defaults.js'));
const FADM = require(path.join(B, 'test/fake-admin.js'));
const WG = FADM.fakeWazoGlobal();
const fullAudit = { log: async (e) => audit.unshift({ id: String(Date.now() + Math.random()), at: new Date().toISOString(), actorName: e.actorName, action: e.action, target: e.target, ok: e.ok ?? true, ip: e.ip ?? null, before: e.before ?? null, after: e.after ?? null, client: null, clientId: null }) };
const admin = new AdminService(FADM.fakeAdminDb({ clients: [{ id: 'c1', name: 'Cabinet médical des Arcades', meta: null }] }), fullAudit, { confirmCode: async (_u, code) => { if (code !== '123456') throw Object.assign(new Error('Code incorrect'), { getStatus: () => 403 }); } }, WG.wazo);
const wadmin = new WazoAdminService(WG.wazo, fullAudit, admin);
// Notes de version : les fichiers de test, jamais le vrai site de Wazo.
const wupd = new WazoUpdateService(FADM.fakeAdminDb(), WG.wazo); wupd.fetchReleases = () => FADM.fakeReleases();
// Vue du parc : le vrai ParcService sur un faux parc de quatre clients.
const { ParcService } = require(path.join(B, 'dist/parc/parc.service.js'));
const FPC = require(path.join(B, 'test/fake-parc.js')).createParc();
const parc = new ParcService(FPC.prisma, FPC.wazo, fullAudit);
// Bouton « Mettre à jour » : un faux hôte prend la demande et avance d'une étape toutes les 2 s.
const { WazoUpgradeService } = require(path.join(B, 'dist/settings/wazo-upgrade.service.js'));
const fs = require('node:fs'); const MAJ = process.env.TELORA_MAJ_DIR = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'maj-')); fs.mkdirSync(path.join(MAJ, 'demande')); fs.mkdirSync(path.join(MAJ, 'etat'));
const wupg = new WazoUpgradeService(FADM.fakeAdminDb(), fullAudit, { confirmCode: async (_u, code) => { if (code !== '123456') throw Object.assign(new Error('Code incorrect'), { getStatus: () => 403 }); } }, wupd);
let majE = {}; const majStep = ['telechargement', 'sauvegarde', 'installation', 'controle'];
const majTour = () => {
  const now = new Date().toISOString(), f = path.join(MAJ, 'demande', 'demande.json');
  if (majE.phase === 'encours') { const s = majStep[majStep.indexOf(majE.etape) + 1]; majE = s ? { ...majE, etape: s } : { ...majE, phase: 'fini', resultat: 'ok', message: '', fin: now }; }
  else if (fs.existsSync(f)) { const d = JSON.parse(fs.readFileSync(f, 'utf8')); if (d.quand <= now) { fs.rmSync(f); majE = { id: d.id, vers: d.vers, de: '25.17', debut: now, phase: 'encours', etape: majStep[0] }; } }
  fs.writeFileSync(path.join(MAJ, 'etat', 'etat.json'), JSON.stringify({ ...majE, vu: now }));
};
majTour(); setInterval(majTour, 2000);
// Charge du serveur : le vrai LoadService sur 60 jours d'historique inventé.
const { LoadService } = require(path.join(B, 'dist/load/load.service.js'));
const FL = require(path.join(B, 'test/fake-load.js')); const HL = FL.hostDir(); const setLoad = () => HL.set(FL.host()); setLoad(); setInterval(setLoad, 30000);
const load = new LoadService(FL.loadDb(FL.history(60)), FL.loadWazo()); const loadReady = load.tick();
function adminRoute(req, res, [, a, x], b) {
  const put = req.method === 'PUT', ip = '127.0.0.1';
  if (a === 'settings') return wrap(res, put ? admin.save(ME, b.values, b.seen ?? {}, b.code, ip) : admin.read(ME));
  if (a === 'synapse-key') return wrap(res, admin.newSynapseKey(ME, b.code, ip));
  if (a === 'test') return wrap(res, admin.test(ME, b.what));
  if (a === 'state') return wrap(res, admin.state(ME));
  if (a === 'load') { const q = new URL(req.url, 'http://x').searchParams; return wrap(res, loadReady.then(() => (x === 'curve' ? load.curve(ME, q.get('k'), q.get('r')) : load.view(ME)))); }
  if (a === 'update') return wrap(res, req.method === 'POST' ? wupd.checkNow(ME) : wupd.view(ME));
  if (a === 'upgrade') return wrap(res, req.method === 'POST' ? wupg.plan(ME, b, ip) : req.method === 'DELETE' ? wupg.cancel(ME, ip) : wupg.view(ME));
  if (a === 'codes') return wrap(res, put ? wadmin.setCode(ME, x, b, ip) : wadmin.codes(ME));
  return wrap(res, put ? wadmin.setSection(ME, x, b.set, b.del, ip) : wadmin.server(ME));
}
const accounts = new AccountsService(adb, auditLog); const authS = new AuthService(adb, auditLog);
// Annuaire : le vrai DirectoryService sur une base et un Wazo en mémoire.
const { DirectoryService } = require(path.join(B, 'dist/clients/directory.service.js'));
const FD = require(path.join(B, 'test/fake-directory.js')).fakeDirectory({ partners: [{ id: 'p1', name: 'VIP Telecom', slug: 'vip', color: '#3563C9', synapseId: null }] });
const dir = new DirectoryService(FD.db, FD.wazo, auditLog);
const pOf = (id) => FD.partners.find((p) => p.id === id);
const asClient = (c) => ({ id: c.id, name: c.name, city: c.city, mainNumber: c.mainNumber, partner: { id: c.partnerId, name: pOf(c.partnerId).name, color: pOf(c.partnerId).color }, internalNote: c.internalNote, synapseId: c.synapseId, synapseUrl: c.synapseId ? `https://synapse.test/clients/${c.synapseId}` : null });
async function wrap(res, p) { try { send(res, 200, (await p) ?? { ok: true }); } catch (e) { send(res, e.getStatus ? e.getStatus() : 500, { message: e.message }); } }

const U = [['u1', 'Accueil', '101'], ['u2', 'Dr Lefèvre', '102'], ['u3', 'Dr Morin', '103'], ['u4', 'Dr Caillaud', '104'], ['u5', 'Secrétariat', '105']]
  .map(([key, who, ext]) => ({ key, who, ext, model: 'Yealink T54W', st: 'ok', email: '' }));
// Sons : le vrai SoundsService sur un faux Wazo. « fermeture » y est rangée en stéréo 44,1 kHz, comme avant la conversion.
const { SoundsService } = require(path.join(B, 'dist/config/sounds.service.js'));
const FSN = require(path.join(B, 'test/fake-sounds.js')).createSounds({ tenant: 'T1' });
const bip = (rate, ch, sec) => { const n = rate * sec * ch, b = Buffer.alloc(44 + n * 2); b.write('RIFF'); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(ch, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * ch * 2, 28); b.writeUInt16LE(ch * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((Math.floor(i / ch) * 2 * Math.PI * 440) / rate)), 44 + i * 2); return b; };
const MOH1 = 'm:00000000-0000-4000-8000-0000000000a1';
FSN.moh.set(MOH1.slice(2), { uuid: MOH1.slice(2), label: 'Classique doux', files: new Map([['classique.wav', bip(8000, 1, 12)]]) });
FSN.cats.set('telora', new Map([['bienvenue.wav', bip(8000, 1, 6)], ['fermeture.wav', bip(44100, 2, 4)]]));
const sounds = new SoundsService(FSN.wazo, auditLog, { get: async () => ({ id: 'c1', wazoTenantUuid: 'T1' }) });
function soundRoute(req, res, [, sid0, act, qs], raw) {
  const M = req.method, ip = '127.0.0.1', q = new URLSearchParams(qs ?? ''), sid = decodeURIComponent(sid0 ?? ''), f = q.get('f') ?? '';
  const then = (p) => wrap(res, p.then((r) => { published.snd = FSN.list(); return r; }));
  if (!sid) return then(sounds.add(ME, 'x', q.get('kind'), q.get('name') ?? '', raw, ip));
  if (act === 'info') return wrap(res, sounds.info(ME, 'x', sid));
  if (act === 'convert') return then(sounds.convert(ME, 'x', sid, ip));
  if (act === 'audio') return sounds.audio(ME, 'x', sid, f).then((b) => { res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': b.length }); res.end(b); }).catch((e) => send(res, e.getStatus?.() ?? 500, { message: e.message }));
  return then(M === 'DELETE' ? sounds.remove(ME, 'x', sid, ip) : sounds.replace(ME, 'x', sid, f, raw, ip));
}
let published = {
  grp: [{ id: 'g1', name: 'Accueil', ext: '600', strat: 'all', ring: 20, members: ['u1', 'u2'], vm: '', moh: MOH1, over: { t: 'files', id: 'q1' } },
        { id: 'g2', name: 'Équipe', ext: '601', strat: 'rr', ring: 15, members: ['u3', 'u4', 'u5'], vm: '', moh: '', over: { t: 'vm', id: 'v20' } }],
  files: [{ id: 'q1', name: 'Accueil', ext: '650', strat: 'long', max: 2, pos: true, moh: MOH1, agents: ['u1', 'u2', 'u3'], over: { t: 'vm', id: 'v7' } }],
  svi: [{ id: 'i1', name: 'Menu principal', ext: '', greet: 's:telora/bienvenue', keys: [{ k: '1', d: { t: 'grp', id: 'g1' } }, { k: '2', d: { t: 'user', id: 'u3' } }], timeout: { t: 'grp', id: 'g1' }, invalid: { t: 'vm', id: 'v20' } }],
  vm: [{ id: 'v8', name: 'Accueil', kind: 'perso', ext: '101', owners: ['u1'], mail: false, email: '', greet: '' },
       { id: 'v7', name: 'Messagerie Accueil', kind: 'grp', ext: '8600', owners: ['u1', 'u2'], mail: true, email: 'accueil@arcades.fr', greet: '' },
       { id: 'v20', name: 'Messagerie générale', kind: 'grp', ext: '8000', owners: ['u1'], mail: true, email: 'contact@arcades.fr', greet: '' }],
  snd: FSN.list(),
  nums: [{ id: 'n1', num: '02 41 87 30 12', type: 'Principal', d: { t: 'plan' }, sch: { hor: 'h1', closed: { t: 'vm', id: 'v20' } } }, { id: 'n2', num: '02 41 87 30 13', type: 'Ligne directe', d: { t: 'user', id: 'u2' } }, { id: 'n3', num: '02 41 87 30 21', type: 'Ligne directe', d: { t: 'svi', id: 'i1' } }],
  plan: { open: { t: 'grp', id: 'g1' }, closed: { t: 'vm', id: 'v20' }, hor: 'h1' },
  hor: [{ id: 'h1', name: 'Bureaux', days: [0, 1, 2, 3, 4, 5, 6].map((d) => (d < 5 ? [[9, 12.5], [14, 17.5]] : [])), hol: ['01/01', '01/05', '08/05', '14/07', '15/08', '01/11', '11/11', '25/12', ...movedHolidays().days.slice(0, 3).map((m) => m.from)], exc: [{ id: 'x02/01', d: '02/01', l: 'Inventaire', mode: 'closed' }, { id: 'x06/02', d: '06/02', l: 'Travaux', mode: 'closed', y: new Date().getFullYear() - 1 }],
    wz: [{ k: 'c:aout', open: false, l: '10 au 20 août', from: '00:00', to: '23:59', wd: [1, 2, 3, 4, 5, 6, 7], md: Array.from({ length: 11 }, (_, i) => i + 10), m: [8] },
      { k: 'c:noel', open: false, l: '24 déc.', from: '16:00', to: '23:59', wd: [1, 2, 3, 4, 5, 6, 7], md: [24], m: [12], d: { t: 'grp', id: 'g1' } }] }],
  users: U, xu: [], hid: [],
  // Numéro présenté, e-mail et mobile : tels que readConfig les lit dans Wazo.
  uo: Object.fromEntries(U.map((x) => [x.key, { cid: 'default', email: x.key === 'u1' ? 'accueil@arcades.fr' : '', mob: '' }])),
};
const { restoreDraft } = require(path.join(B, 'dist/config/restore.js'));
let display = null, draft = null, draftNotes = [], versions = [], closure = null, audit = [];
const ME = { id: 'u-gc', name: 'Quentin', kind: process.env.KIND || 'GC', partnerId: process.env.KIND === 'PARTNER' ? 'p1' : null };
const ops = new OpsService({ client: { update: async ({ data }) => { cmeta = data.meta; } } }, fw, { log: async (e) => audit.unshift({ id: String(Date.now() + Math.random()), at: new Date().toISOString(), actorName: e.actorName, action: e.action, target: e.target, ok: e.ok ?? true }) },
  { get: async () => ({ id: '11111111-1111-4111-8111-111111111111', wazoTenantUuid: FW.T, meta: cmeta, mainNumber: '02 41 87 30 12' }), postes: async () => FW.postes() });
// Trunk : le vrai RaccordementService sur son faux Wazo (aucun contexte sortant au départ).
const { RaccordementService } = require(path.join(B, 'dist/ops/raccordement.service.js'));
const FR = require(path.join(B, 'test/fake-raccordement.js'));
const FRW = FR.fakeRaccordement();
const rclient = { id: '11111111-1111-4111-8111-111111111111', wazoTenantUuid: FR.T, wazoContext: 'ctx-int', meta: {}, mainNumber: '02 41 87 30 12' };
const racc = new RaccordementService({ client: { update: async ({ data }) => { rclient.meta = data.meta; } } }, FRW.wazo, auditLog, { get: async () => rclient });
function raccRoute(req, res, m, b) {
  const [, a, x, y] = m; const M = req.method, ip = '127.0.0.1';
  if (!a) return wrap(res, racc.read(ME, 'x'));
  if (a === 'test') return wrap(res, racc.test(ME, 'x', b.number, ip));
  if (a === 'reparer') return wrap(res, racc.repair(ME, 'x', ip));
  if (a === 'autorisations') return wrap(res, racc.setAllow(ME, 'x', x, b.enabled, b.reason, ip));
  if (a === 'trunks' && x === 'apercu') return wrap(res, racc.preview(ME, 'x', b));
  if (a === 'trunks') return wrap(res, M === 'POST' ? racc.createTrunk(ME, 'x', b, ip) : M === 'PUT' ? racc.updateTrunk(ME, 'x', Number(x), b, ip) : racc.deleteTrunk(ME, 'x', Number(x), ip));
  return wrap(res, y ? racc.reorder(ME, 'x', Number(x), b.trunkIds, ip) : M === 'POST' ? racc.saveOutcall(ME, 'x', null, b, ip) : M === 'PUT' ? racc.saveOutcall(ME, 'x', Number(x), b, ip) : racc.deleteOutcall(ME, 'x', Number(x), ip));
}
// « Pourquoi ça ne sonne pas ? » : le vrai DiagService. Le poste 105 est un softphone enregistré ; TRUNK=down coupe l'opérateur.
const { DiagService } = require(path.join(B, 'dist/ops/diag.service.js'));
const dwz = { get: async (p, t) => (p === '/confd/1.1/trunks' ? { items: [{ id: 1, endpoint_sip: { uuid: 'ept', label: 'Opérateur Voix' } }] } : p.startsWith('/calld/1.0/trunks') ? { items: [{ id: 1, registered: process.env.TRUNK !== 'down' }] }
  : p.startsWith('/confd/1.1/endpoints/sip/') ? { registration_section_options: [['server_uri', 'sip:op.example'], ['client_uri', 'sip:x@op.example']] } : p.endsWith('/fallbacks') ? null : fw.get(p, t)), endpointStates: async () => new Map([['sip0', 'Not in use'], ['sip4', 'Not in use']]) };
const diag = new DiagService(dwz, { get: async () => ({ id: 'c1', wazoTenantUuid: FW.T, meta: {} }), postes: async () => FW.postes() }, { board: (...a) => fws.board(...a) });
const fws = new ForwardsService({ client: { update: async ({ data }) => { cmeta = data.meta; } } }, fw, { log: async (e) => audit.unshift({ id: String(Date.now() + Math.random()), at: new Date().toISOString(), actorName: e.actorName, action: e.action, target: e.target, ok: e.ok ?? true }) },
  { get: async () => ({ id: '11111111-1111-4111-8111-111111111111', wazoTenantUuid: FW.T, meta: cmeta }), postes: async () => FW.postes() });
// Présence et renvois : le vrai ForwardsService sur le même faux Wazo.
async function presRoute(m, parts, b, ip) {
  if (m === 'GET' && parts[1] === 'board') return fws.board(ME, 'x');
  if (m === 'POST' && parts[2] === 'check') return fws.preview(ME, 'x', parts[1], b.destination);
  if (m === 'GET' && parts[2] === 'rights') return fws.rights(ME, 'x', parts[1]);
  if (m === 'PUT' && parts[2] === 'rights') return fws.setRight(ME, 'x', parts[1], Number(parts[3]), b.enabled, ip);
  if (m === 'PUT' && parts[2] === 'state') return fws.setState(ME, 'x', parts[1], b.state, ip);
  if (m === 'PUT' && parts[2] === 'forwards') return parts[3] ? fws.setOne(ME, 'x', parts[1], parts[3], b, ip) : fws.setAll(ME, 'x', parts[1], b, ip);
  return undefined;
}
// Touches programmables : le vrai FunckeysService sur le même faux Wazo.
const { FunckeysService } = require(path.join(B, 'dist/ops/funckeys.service.js'));
const fks = new FunckeysService(fw, auditLog, { get: async () => ({ id: '11111111-1111-4111-8111-111111111111', wazoTenantUuid: FW.T, meta: cmeta }), postes: async () => FW.postes() });
function keysRoute(req, res, m, b) {
  const [, qs, user, a] = m; const M = req.method, ip = '127.0.0.1';
  if (!user) return wrap(res, fks.view(ME, 'x', new URLSearchParams(qs ?? '').get('user')));
  if (a === 'blf' && DECT.some((p) => p.userUuid === user)) return wrap(res, fks.view(ME, 'x', null).then((v) => ({ ...v, annuaire: { ajoutes: 4, total: 4 } })));
  if (a === 'blf') return wrap(res, ops.autoBlf(ME, 'x', user, ip).then(() => fks.view(ME, 'x', user)));
  if (a === 'move') return wrap(res, fks.move(ME, 'x', user, b.from, b.to, ip));
  return wrap(res, M === 'DELETE' ? fks.remove(ME, 'x', user, Number(a), ip) : fks.save(ME, 'x', user, Number(a), b, ip));
}
// Espace client : les vrais services d'accès et de gestion, sur une base en mémoire.
const { PortalAccessService } = require(path.join(B, 'dist/portal/portal-access.service.js'));
const { PortalService } = require(path.join(B, 'dist/portal/portal.service.js'));
const pclient = { id: '11111111-1111-4111-8111-111111111111', name: 'Cabinet médical des Arcades', partnerId: 'p1', wazoTenantUuid: FW.T, meta: null, partner: { id: 'p1', name: 'VIP Telecom', color: '#3563C9' } };
const FPO = require(path.join(B, 'test/fake-portal.js')).fakePortal({ clients: [pclient], published: () => ({ ...published, users: U.map((u, i) => ({ ...u, key: `0000000${i + 1}-aaaa-4aaa-8aaa-00000000000${i + 1}` })), hor: published.hor.map((h) => ({ ...h, days: Array(7).fill([[0, 24]]), hol: [], exc: [], wz: [] })) }) }); // ouvert à toute heure : fermer et rouvrir se testent quand on veut
const paccess = new PortalAccessService(FPO.db, auditLog, { get: async () => pclient });
const CDR = require(path.join(B, 'test/fake-cdr.js')).fakeCdr();
const { PortalCallsService } = require(path.join(B, 'dist/portal/portal-calls.service.js'));
const portal = new PortalService(FPO.db, auditLog, FPO.cfg, fws, ops, new PortalCallsService({ get: async (p, t) => (p.startsWith('/call-logd/') ? CDR(p) : fw.get(p, t)) }), psets);
const PCK = '__Host-telora-espace';
async function portalRoute(req, res, path0, b) {
  const M = req.method, ip = '127.0.0.1', raw = (new RegExp(`${PCK}=([\\w-]+)`).exec(req.headers.cookie ?? '') ?? [])[1] ?? '';
  const enter = (p) => wrap(res, p.then((r) => { res.setHeader('Set-Cookie', `${PCK}=${r.session ?? r}; Path=/; Secure; HttpOnly; SameSite=Strict`); return { next: r.next }; }));
  if (path0 === 'check') return wrap(res, paccess.check(b.token, raw));
  if (path0 === 'login') return enter(paccess.login(b.token, b.password, ip));
  if (path0 === 'password') return enter(paccess.choose(b.token, b.password, ip));
  const p = await paccess.session(raw, ip, path0.startsWith('totp/'));
  if (!p) return send(res, 401, { message: 'Unauthorized' });
  if (path0 === 'totp/setup') return wrap(res, paccess.setupTotp(p));
  if (path0 === 'totp/verify') return enter(paccess.verifyTotp(p, b.code));
  if (path0 === 'logout') return wrap(res, paccess.logout(p));
  const [a, x, y, audio] = path0.split('?')[0].split('/'), run = (f) => wrap(res, (async () => f())());
  if (!a) return run(() => portal.home(p));
  if (a === 'look') return run(() => (M === 'DELETE' ? portal.resetLook(p) : portal.setLook(p, b)));
  if (a === 'logo' && M === 'GET') return portal.logo(p).then((d) => { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(d); }, () => send(res, 404, {}));
  if (a === 'logo') return run(() => portal.setLogo(p, M === 'DELETE' ? null : b.png));
  if (a === 'close' || a === 'reopen') return run(() => portal[a](p));
  if (a === 'closures') return run(() => (M === 'POST' ? portal.addClosure(p, b) : portal.removeClosure(p, x)));
  if (a === 'forwards') return run(() => (x ? portal.setForward(p, x, b) : portal.forwards(p)));
  if (a === 'phones') return run(() => (M === 'PUT' ? portal.choosePhones(p, b) : portal.phones(p)));
  if (a === 'walls') return run(() => (M === 'DELETE' ? portal.removeWall(p, x) : portal.addWall(p, b.jpg)));
  if (a === 'hours') return run(() => (M === 'PUT' ? portal.setHours(p, b.days, b.was) : portal.hours(p)));
  if (a === 'missed') return run(() => portal.missed(p));
  const Q = Object.fromEntries(new URL(`http://x${req.url}`).searchParams);
  if (a === 'stats') return run(() => portal.stats(p, Q));
  if (a === 'live') return run(() => portal.live(p));
  if (a === 'log' && x) return portal.exportCalls(p, Q, Q).then((f) => { res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="appels.csv"' }); require('stream').Readable.from(f).pipe(res); }, (e) => send(res, e.getStatus?.() ?? 500, { message: e.message }));
  if (a === 'log') return run(() => portal.calls(p, Q, Q, Number(Q.page ?? 0)));
  if (audio) return portal.recording(p, Number(x), y).then((f) => { res.writeHead(200, { 'Content-Type': f.type }); res.end(f.body); });
  return run(() => (x ? portal.deleteMessage(p, Number(x), y) : portal.messages(p)));
}
function portalAdmin(req, res, [, a, cid], b) {
  const id = pclient.id, ip = '127.0.0.1', M = req.method;
  if (a === 'link') return wrap(res, paccess.renew(ME, id, ip));
  if (a) return wrap(res, paccess.removeClosure(ME, id, cid, ip));
  return wrap(res, M === 'POST' ? paccess.create(ME, id, ip) : M === 'PUT' ? paccess.save(ME, id, b, ip) : paccess.view(ME, id));
}
// Fonctions de service (interception, conférences...) : le vrai FeaturesService sur le même faux Wazo.
const { FeaturesService } = require(path.join(B, 'dist/ops/features.service.js'));
const feats = new FeaturesService(fw, auditLog, { get: async () => ({ id: '11111111-1111-4111-8111-111111111111', wazoTenantUuid: FW.T, wazoContext: 'arcades-internal', meta: cmeta }) });
function featRoute(req, res, m, b) {
  const [, kind, fid] = m; const M = req.method, ip = '127.0.0.1';
  if (kind === 'choices') return wrap(res, feats.choices(ME, 'x'));
  if (kind === 'fax') return wrap(res, M === 'DELETE' ? feats.faxDelete(ME, 'x', fid, ip) : feats.faxSave(ME, 'x', fid ?? null, b, ip));
  if (M === 'GET') return wrap(res, feats.get(ME, 'x', kind, fid));
  if (M === 'POST') return wrap(res, feats.create(ME, 'x', kind, b, ip));
  if (M === 'PUT') return wrap(res, feats.update(ME, 'x', kind, fid, b, ip));
  return wrap(res, feats.delete(ME, 'x', kind, fid, ip));
}
async function opsRoute(req, res, u, b) {
  const q = new URL('http://x' + u); const parts = q.pathname.split('/').slice(4); const m = req.method; const ip = '127.0.0.1';
  try {
    let r;
    if (parts[0] === 'diag') return send(res, 200, await diag.live(ME, 'x'));
    if (parts[0] === 'pres' && parts.length > 1 && parts[2] !== 'dnd') { r = await presRoute(m, parts, b, ip); return r ? send(res, 200, r) : send(res, 404, { message: 'route ops inconnue' }); }
    if (m === 'GET' && parts.length === 1) r = parts[0] === 'keys' && q.searchParams.get('user') ? await ops.keysFor(ME, 'x', q.searchParams.get('user')) : await ops.read(ME, 'x', parts[0]);
    else if (m === 'POST' && parts[0] === 'prov') r = await ops.assign(ME, 'x', b.deviceId, b.lineId, ip);
    else if (m === 'POST' && parts[0] === 'keys') r = await ops.autoBlf(ME, 'x', parts[1], ip);
    else if (m === 'PUT' && parts[0] === 'pres') r = await ops.setDnd(ME, 'x', parts[1], b.enabled, ip);
    else if (m === 'PUT' && parts[0] === 'perm') r = await ops.setPerm(ME, 'x', Number(parts[1]), b.enabled, ip);
    else if (m === 'PUT' && parts[0] === 'rec' && parts[1] === 'announce') r = await ops.setAnnounce(ME, 'x', b.sound, ip);
    else if (m === 'PUT' && parts[0] === 'rec') r = await ops.setRecRule(ME, 'x', parts[2], b.enabled, ip);
    else if (m === 'GET' && parts[0] === 'rec') { const f = await ops.recording(ME, 'x', Number(parts[1]), parts[2], ip); res.writeHead(200, { 'Content-Type': f.type }); return res.end(f.body); }
    else if (m === 'PUT' && parts[0] === 'alerts') r = await ops.setAlert(ME, 'x', parts[1], b.enabled, ip);
    else return send(res, 404, { message: 'route ops inconnue' });
    send(res, 200, r ?? { ok: true });
  } catch (e) { console.error('OPS', u, e.message); send(res, e.getStatus ? e.getStatus() : 500, { message: e.message }); }
}
// Plan des locaux (BETA) : le vrai LocauxService sur une base en mémoire. La recherche
// d'adresse et de bâtiment interroge les vrais services publics (BAN, RNB, BD TOPO).
const { LocauxService } = require(path.join(B, 'dist/locaux/locaux.service.js'));
const locaux = new LocauxService(require(path.join(B, 'test/fake-locaux.js')).fakeLocauxDb(), { get: async () => ({ id: client.id, city: client.city, partnerId: 'p1', meta: null }) }, auditLog);
function locauxRoute(req, res, m, b, raw) {
  const [, a, lv, qs] = m; const M = req.method, ip = '127.0.0.1';
  if (lv !== undefined) {
    if (M === 'PUT') return wrap(res, locaux.putImage(ME, 'x', a, Number(lv), raw, ip));
    if (M === 'DELETE') return wrap(res, locaux.delImage(ME, 'x', a, Number(lv), ip));
    return locaux.getImage(ME, 'x', a, Number(lv)).then((f) => { res.writeHead(200, { 'Content-Type': f.mime }); res.end(Buffer.from(f.bytes)); }).catch((e) => send(res, 404, { message: e.message }));
  }
  if (!a) return wrap(res, locaux.get(ME, 'x'));
  if (a === 'adresses') return wrap(res, locaux.search(ME, 'x', new URLSearchParams(qs ?? '').get('q') ?? ''));
  if (a === 'batiments') return wrap(res, locaux.buildings(ME, 'x', b));
  return wrap(res, M === 'DELETE' ? locaux.remove(ME, 'x', a, ip) : locaux.save(ME, 'x', a, b, ip));
}
// Essais réels : le vrai CallTestService sur un faux wazo-calld. Le poste décroche au bout de 3 s ;
// le numéro du SVI est pris tout de suite et la touche 1 fait sonner l'accueil.
const { CallTestService } = require(path.join(B, 'dist/ops/call-test.service.js'));
const later = (F, ms, f) => { const cur = F.calls; setTimeout(() => { if (F.calls === cur || F.calls.length > 1) f(); }, ms); };
const FCALL = require(path.join(B, 'test/fake-calls.js')).createCalls({
  lines: U.map((u, i) => ({ id: i + 1, extensions: [{ exten: u.ext }], users: [{ uuid: `u-${u.ext}`, firstname: u.who, lastname: '' }], endpoint_sip: { name: `s${i}` } })),
  incalls: [['0241873012', 1], ['0241873013', 2], ['0241873021', 3]].map(([exten, id]) => ({ id, extensions: [{ exten, context: 'ctx-incall' }] })),
  states: U.map((_, i) => [`s${i}`, 'Not in use']),
  script: (F, kind, b) => {
    if (kind === 'poste') return later(F, 3000, () => F.answer(b.source.line_id));
    if (b.exten === '0241873021') return later(F, 300, () => F.up());
    later(F, 300, () => F.ringLine(b.exten === '0241873013' ? 2 : 1));
  },
});
FCALL.onKey = (p) => { if (p.endsWith('digits=1')) FCALL.ringLine(1); };
const essais = new CallTestService(FCALL.wazo, auditLog, { get: async () => ({ id: 'c1', wazoTenantUuid: 'T1' }) });
function essaiRoute(req, res, what, b) {
  const M = req.method, ok = (p) => wrap(res, p.then((test) => ({ test }))), ip = '127.0.0.1';
  if (!what) return ok(M === 'DELETE' ? essais.stop(ME, 'x') : essais.read(ME, 'x'));
  if (what === 'route') return ok(essais.route(ME, 'x', b.num, ip));
  if (what === 'touche') return ok(essais.keys(ME, 'x', b.digit));
  return ok(essais.ring(ME, 'x', Number(what.split('/')[1]), ip));
}
// Modèles d'installation : le vrai service. Un client créé à l'écran a sa propre configuration, vide au départ.
const { TemplatesService } = require(path.join(B, 'dist/config/templates.service.js'));
const own = {};
const mine = (id) => (FD.clients.some((c) => c.id === id) ? (own[id] ??= { draft: null, published: { grp: [], files: [], svi: [], vm: [], snd: published.snd, nums: [], plan: { open: null, closed: null, hor: 'new-h-bureaux' }, hor: [{ id: 'new-h-bureaux', name: 'Bureaux', days: [[], [], [], [], [], [], []], hol: [], exc: [] }], users: [], uo: {}, xu: [], hid: [] } }) : null);
const tpls = new TemplatesService({ get: async (_u, id) => ({ ...(mine(id) ?? { published, draft }), defaults: callDefaults(null) }), saveDraft: async (_u, id, d) => { const m = mine(id); if (m) m.draft = d; else draft = d; } },
  { get: async (_u, id) => ({ meta: null, ...(FD.clients.find((c) => c.id === id) ?? client) }) }, admin, fullAudit);
const client = { id: '11111111-1111-4111-8111-111111111111', name: 'Cabinet médical des Arcades', city: 'Angers', mainNumber: '02 41 87 30 12', partner: { id: 'p1', name: 'VIP Telecom', color: '#3563C9' }, internalNote: null };
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const raw = Buffer.concat(chunks); const body = raw.toString('utf8');
    const u = req.url.replace(/^\/api/, ''); const b = body && req.headers['content-type']?.includes('json') ? JSON.parse(body) : {};
    let lm; if ((lm = u.match(/^\/clients\/[\w-]+\/locaux(?:\/([\w-]+))?(?:\/plans\/(\d+))?(?:\?(.*))?$/))) return locauxRoute(req, res, lm, b, raw);
    let sm; if ((sm = u.match(/^\/clients\/[\w-]+\/sounds(?:\/([^/?]+))?(?:\/(info|audio|convert))?(?:\?(.*))?$/))) return soundRoute(req, res, sm, raw);
    if (u === '/auth/me') return send(res, 200, { ...ME, mfaPassed: true, display });
    if (u === '/auth/display' && req.method === 'PUT') { display = b; return send(res, 200, b); }
    if (u.startsWith('/fonds/')) return portal.wall(u.slice(7)).then((d) => { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); res.end(d); }, () => send(res, 404, {}));
    if (u === '/portal' || u.startsWith('/portal/')) return portalRoute(req, res, u.slice(8), b);
    let po; if ((po = u.match(/^\/clients\/[\w-]+\/portal(?:\/(link|closures)(?:\/([\w-]+))?)?$/))) return portalAdmin(req, res, po, b);
    if (u === '/parc') return wrap(res, parc.view(ME));
    if (u === '/parc/actions') return wrap(res, parc.act(ME, b.action, b.ids, '127.0.0.1'));
    let es; if ((es = u.match(/^\/clients\/[\w-]+\/essais(?:\/(route|touche|poste\/\d+))?$/))) return essaiRoute(req, res, es[1], b);
    if (u.includes('/ops/')) return opsRoute(req, res, u, b);
    let rk;
    if ((rk = u.match(/^\/clients\/[\w-]+\/features\/(choices|fax|pick|conf|park|page|filt|sb|perm)(?:\/([\w-]+))?$/))) return featRoute(req, res, rk, b);
    if (/^\/clients\/[\w-]+\/voicemails\/\d+\/messages$/.test(u)) return send(res, 200, { messages: [{ id: 'm1', folder: 'new', folderName: 'Nouveaux', from: '06 12 34 56 78', at: new Date().toISOString(), duration: 42 }] });
    if ((rk = u.match(/^\/clients\/[\w-]+\/funckeys(?:\?(.*))?(?:\/([\w-]+)\/(\w+))?$/))) return keysRoute(req, res, rk, b);
    if ((rk = u.match(/^\/clients\/[\w-]+\/raccordement(?:\/(trunks|sorties|autorisations|test|reparer)(?:\/(\w+))?(?:\/(trunks))?)?$/))) return raccRoute(req, res, rk, b);
    let dv;
    if (/^\/clients\/[\w-]+\/devices\/models$/.test(u)) return wrap(res, require(path.join(B, 'dist/devices/models.catalog.js')).PHONE_MODELS);
    if ((dv = u.match(/^\/clients\/[\w-]+\/devices\/([0-9a-f]{32})\/sync$/))) return wrap(res, psets.syncState(ME, 'x', dv[1]));
    if (/^\/clients\/[\w-]+\/rps\/[0-9a-f]{32}(?:\/resend)?$/.test(u)) return wrap(res, Promise.resolve({ state: 'NON_CONCERNE', error: null, at: null, configured: false, sn: null }));
    if ((dv = u.match(/^\/clients\/[\w-]+\/devices\/(?:clock(?:\/(apply))?|([0-9a-f]{32})\/clock)$/))) {
      const [, apply, dev] = dv;
      if (dev) return wrap(res, clock.device(ME, 'x', dev));
      if (apply) return wrap(res, clock.applyClient(ME, 'x', '127.0.0.1'));
      return wrap(res, req.method === 'PUT' ? clock.setZone(ME, 'x', b.zone, '127.0.0.1') : clock.summary(ME, 'x'));
    }
    if ((dv = u.match(/^\/clients\/[\w-]+\/devices\/(?:settings(?:\/(catalog))?|([0-9a-f]{32})\/settings)$/))) {
      const [, cat, dev] = dv;
      if (cat) return wrap(res, psets.catalog());
      if (dev) return wrap(res, req.method === 'PUT' ? psets.saveDevice(ME, 'x', dev, b, '127.0.0.1') : psets.deviceSettings(ME, 'x', dev));
      return wrap(res, req.method === 'PUT' ? psets.saveClient(ME, 'x', b, '127.0.0.1') : psets.client(ME, 'x'));
    }
    if ((dv = u.match(/^\/clients\/[\w-]+\/devices(?:\/(provisioning|[0-9a-f]{32})(?:\/(access|secure|reveal|candidates|dissociate|replace|borne))?)?$/))) {
      const [, a, act] = dv;
      if (a === 'provisioning') return wrap(res, devs.provisioning(ME, 'x'));
      if (!a) return wrap(res, devs.prepare(ME, 'x', b, '127.0.0.1'));
      if (!act && req.method === 'DELETE') return wrap(res, devs.remove(ME, 'x', a, b.confirm, '127.0.0.1'));
      if (act === 'borne') return wrap(res, req.method === 'PUT' ? devs.saveBorne(ME, 'x', a, b, '127.0.0.1') : devs.borne(ME, 'x', a));
      if (act === 'candidates') return wrap(res, devs.candidates(ME, 'x', a));
      if (act === 'dissociate') return wrap(res, devs.dissociate(ME, 'x', a, '127.0.0.1'));
      if (act === 'replace') return wrap(res, devs.replace(ME, 'x', a, b, '127.0.0.1'));
      if (act === 'access') return wrap(res, devs.access(ME, 'x', a));
      if (act === 'secure') return wrap(res, devs.secure(ME, 'x', a, '127.0.0.1'));
      if (act === 'reveal') return wrap(res, devs.reveal(ME, 'x', a, b.code, '127.0.0.1'));
    }
    let pm;
    if ((pm = u.match(/^\/clients\/[\w-]+\/phonebooks(?:\/([\w-]+))?(?:\/(contacts|import|export))?(?:\/([\w-]+))?(?:\?(.*))?$/))) {
      const [, bk, sub, cid, qs] = pm; const M = req.method, ip = '127.0.0.1', id = 'x';
      if (!bk) return wrap(res, M === 'POST' ? books.create(ME, id, b, ip) : books.list(ME, id));
      if (!sub) return wrap(res, M === 'PUT' ? books.update(ME, id, bk, b, ip) : books.remove(ME, id, bk, ip));
      if (sub === 'import') return wrap(res, books.importCsv(ME, id, bk, Buffer.from(body, 'utf8'), ip));
      if (sub === 'export') return books.exportCsv(ME, id, bk).then((f) => { res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="export.csv"' }); res.end(f.body); });
      if (!cid) return wrap(res, M === 'POST' ? books.addContact(ME, id, bk, b, ip) : books.contacts(ME, id, bk, { search: new URLSearchParams(qs ?? '').get('search') ?? '' }));
      return wrap(res, M === 'PUT' ? books.updateContact(ME, id, bk, cid, b, ip) : books.removeContact(ME, id, bk, cid, ip));
    }
    if (u === '/clients' && req.method === 'POST') return wrap(res, dir.createClient(ME, b, '127.0.0.1'));
    if (u === '/clients') return send(res, 200, [{ id: client.id, name: client.name, city: client.city, partner: client.partner, mainNumber: client.mainNumber, total: 5, reg: 4, off: 1, fail: 0, wazoOk: true },
      ...FD.clients.map((c) => ({ ...asClient(c), total: 0, reg: 0, off: 0, fail: 0, wazoOk: true }))]);
    if (u === '/partners' && req.method === 'POST') return wrap(res, dir.createPartner(ME, b, '127.0.0.1'));
    if (u === '/partners') return send(res, 200, FD.partners.map((p) => ({ ...p, _count: { clients: FD.clients.filter((c) => c.partnerId === p.id).length + (p.id === 'p1' ? 1 : 0) } })));
    let dm; if ((dm = u.match(/^\/partners\/([\w-]+)$/)) && req.method === 'PATCH') return wrap(res, dir.updatePartner(ME, dm[1], b, '127.0.0.1'));
    if ((dm = u.match(/^\/clients\/([\w-]+)$/))) {
      if (req.method === 'PATCH') return wrap(res, dir.updateClient(ME, dm[1], b, '127.0.0.1'));
      const fc = FD.clients.find((c) => c.id === dm[1]); if (fc) return send(res, 200, asClient(fc));
    }
    if (u === '/accounts' && req.method === 'GET') return wrap(res, accounts.list(ME));
    if (u === '/accounts' && req.method === 'POST') return wrap(res, accounts.create(ME, b, '127.0.0.1'));
    let am; if ((am = u.match(/^\/accounts\/([\w-]+)\/link$/))) return wrap(res, accounts.relink(ME, am[1], '127.0.0.1'));
    if ((am = u.match(/^\/accounts\/([\w-]+)\/active$/))) return wrap(res, accounts.setActive(ME, am[1], b.active, '127.0.0.1'));
    if (u === '/auth/invitation/check') return wrap(res, authS.checkInvitation(b.token));
    if (u === '/auth/invitation/accept') return wrap(res, authS.acceptInvitation(b.token, b.password, '127.0.0.1', '').then((r) => ({ next: r.next })));
    if (u === '/auth/totp/setup') return send(res, 200, { qr: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', secret: 'JBSWY3DPEHPK3PXP' });
    let ad; if ((ad = u.split('?')[0].match(/^\/admin\/(settings|synapse-key|test|state|load|update|upgrade|codes|server)(?:\/([\w-]+))?$/))) return adminRoute(req, res, ad, b);
    if (u.startsWith('/audit/all')) { const q = new URL('http://x' + u).searchParams, w = (q.get('q') ?? '').toLowerCase(); return send(res, 200, { rows: audit.filter((a) => (!w || `${a.actorName} ${a.action} ${a.target}`.toLowerCase().includes(w)) && (!q.get('failed') || !a.ok)), more: false }); }
    if (u.startsWith('/audit')) return send(res, 200, audit);
    if (u === `/clients/${client.id}`) return send(res, 200, client);
    if (u.endsWith('/postes')) return send(res, 200, [...U.map((x, i) => ({ lineId: i + 1, deviceId: i ? 'd'.repeat(31) + (i % 4) : 'a'.repeat(32), fam: 'fixe', userUuid: `0000000${i + 1}-aaaa-4aaa-8aaa-00000000000${i + 1}`, ext: x.ext, who: x.who, model: x.model, mac: '80:5E:C0:00:00:0' + i, ip: '10.0.0.' + i, st: 'ok', detail: 'Enregistré' })), ...DECT]);
    if (u === '/templates') return wrap(res, (async () => tpls.list(ME))());
    let tm; if ((tm = u.match(/^\/clients\/([\w-]+)\/template(\/save)?$/))) return wrap(res, tm[2] ? tpls.save(ME, tm[1], b, '127.0.0.1') : tpls.apply(ME, tm[1], b, '127.0.0.1'));
    const om = u.match(/^\/clients\/([\w-]+)\/(config|draft)$/), o = om && mine(om[1]);
    if (o && om[2] === 'config') return send(res, 200, { ...o, draftBy: o.draft ? 'Quentin' : null, draftAt: null, versions: [], closure: null, defaults: callDefaults(null) });
    if (o) { o.draft = req.method === 'PUT' ? b.data : null; return send(res, 200, { ok: true }); }
    if (u.endsWith('/config')) return send(res, 200, { published, draft, draftBy: draft ? 'Quentin' : null, draftAt: null, draftNotes: draft ? draftNotes : [], versions: versions.map(({ snapshot, before, ...v }) => ({ ...v, interrupted: false, undo: true })), closure, defaults: callDefaults(null) });
    if (u.endsWith('/draft') && req.method === 'PUT') { draft = b.data; return send(res, 200, { ok: true }); }
    if (u.endsWith('/draft') && req.method === 'DELETE') { draft = null; return send(res, 200, { ok: true }); }
    if (u.endsWith('/publish')) { setTimeout(() => { const ids = new Map(); let s = JSON.stringify({ ...draft, tpl: undefined }); s = s.replace(/"new-([a-z]+)-([a-z0-9]+)"/g, (m, t, r) => `"${t[0]}${900 + Math.floor(Math.random() * 99)}"`); const before = published; published = JSON.parse(s); versions.unshift({ id: '22222222-2222-4222-8222-' + String(Date.now()).padStart(12, '0').slice(-12), at: new Date().toISOString(), actorName: 'Quentin', changes: b.changes, snapshot: published, before }); audit.unshift({ id: String(Date.now()), at: new Date().toISOString(), actorName: 'Quentin', action: `Publication : ${b.changes.length} changement(s)`, target: null, ok: true }); draft = null; send(res, 200, { ok: true, done: [] }); }, 900); return; }
    if (u.endsWith('/closure') && req.method === 'POST') { closure = { at: new Date().toISOString(), untilLabel: 'jusqu’à 14 h', sound: b.sound, actorName: 'Quentin' }; return send(res, 200, { ok: true }); }
    if (u.endsWith('/closure') && req.method === 'DELETE') { closure = null; return send(res, 200, { ok: true }); }
    if (u.includes('/restore')) { const v = versions.find((x) => u.includes(x.id)), back = restoreDraft(b.undo ? v.before : v.snapshot, published); draft = back.draft; draftNotes = back.notes; return send(res, 200, { ok: true, nothing: false, notes: draftNotes }); }
    send(res, 404, { message: 'introuvable ' + u });
  });
}).listen(+(process.env.API_PORT || 3001), () => console.log('mock 3001'));
// Mandataire : /api vers la fausse API, le reste vers Next.
http.createServer((req, res) => {
  const target = req.url.startsWith('/api') ? +(process.env.API_PORT || 3001) : +(process.env.NEXT_PORT || 3000);
  const p = http.request({ host: '127.0.0.1', port: target, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  req.pipe(p); p.on('error', () => { res.writeHead(502); res.end(); });
}).listen(+(process.env.PROXY_PORT || 3002), () => console.log('proxy 3002'));
