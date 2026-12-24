// Liaison Synapse de bout en bout côté Telora : envoi, publication, changements des deux
// côtés, avec les vrais services sur un faux Wazo à mémoire. Lancer après `npm run build`.
// Avec TELORA_TEST_DB (base jetable, migrations posées), le même parcours passe sur PostgreSQL.
require('reflect-metadata');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { fakeTelephonie } = require('./fake-telephonie');
const { fakeTables } = require('./fake-tables');
const { ConfigService } = require('../dist/config/config.service.js');
const { ClientsService } = require('../dist/clients/clients.service.js');
const { DirectoryService } = require('../dist/clients/directory.service.js');
const { DevicesService } = require('../dist/devices/devices.service.js');
const { FunckeysService } = require('../dist/ops/funckeys.service.js');
const { SyncService } = require('../dist/sync/sync.service.js');
const { PhoneFinisher } = require('../dist/sync/phone-finisher.js');

const Q = { id: null, name: 'Quentin', kind: 'GC', partnerId: null };
const J = (x) => JSON.parse(JSON.stringify(x));
let pg = null;
after(() => pg?.$disconnect());
async function setup() {
  process.env.APP_ORIGIN = 'https://telora.test';
  const F = fakeTelephonie();
  let db;
  if (process.env.TELORA_TEST_DB) {
    const { PrismaClient } = require('@prisma/client');
    db = pg ??= new PrismaClient({ datasourceUrl: process.env.TELORA_TEST_DB });
    await db.rpsDevice.deleteMany(); await db.client.deleteMany(); await db.partner.deleteMany();
  } else db = fakeTables(['partner', 'client', 'configDraft', 'configVersion', 'closure', 'synapseLink', 'auditLog', 'rpsDevice', 'deviceSync']);
  const audit = { log: async (e) => { await db.auditLog.create({ data: { actorId: e.actorId ?? null, actorName: e.actorName, action: e.action, target: e.target ?? null, clientId: e.clientId ?? null, ok: e.ok ?? true, after: e.after ? J(e.after) : undefined } }); } };
  const clients = new ClientsService(db, F.wazo, audit), cfg = new ConfigService(db, F.wazo, audit, clients);
  const rps = []; const rpsSvc = { syncDevice: async (c, d) => { const x = [...F.tenants.values()].flatMap((t) => t.devices).find((y) => y.id === d); rps.push([x.mac, x.sn ?? null]); }, unregister: async () => undefined };
  const devices = new DevicesService(F.wazo, audit, {}, clients, rpsSvc);
  const sync = new SyncService(db, F.wazo, audit, new DirectoryService(db, F.wazo, audit), clients, cfg, new PhoneFinisher(F.wazo, devices, new FunckeysService(F.wazo, audit, clients), rpsSvc));
  cfg.onPublish(sync);
  const T = () => [...F.tenants.values()][0];
  const x = { F, db, cfg, sync, rps, T, id: null,
    async send(sites, more = {}) { const r = x.id ? await sync.read('42') : null; const out = await sync.send('42', { ...FICHE, sites, rev: r?.rev ?? undefined, ...more }, ''); x.id = out.clientId; return out; },
    async publish() { const r = await cfg.publish(Q, x.id, [], ''); await x.idle(); return r; },
    // Les finitions partent toutes seules après la publication : on attend qu'elles soient finies.
    async idle() { for (let i = 0; i < 200; i++) { await new Promise((r) => setTimeout(r, 5)); const l = await db.synapseLink.findUnique({ where: { clientId: x.id } }); if (!l.wait && !l.todo?.ready && !sync.work.size) return; } throw new Error('finitions jamais terminées'); },
    async edit(fn) { const r = await cfg.get(Q, x.id); const D = J(r.draft ?? r.published); fn(D); await cfg.saveDraft(Q, x.id, D, r.draftAt ? new Date(r.draftAt).toISOString() : null); },
    conf: async () => { const r = await cfg.get(Q, x.id); return r; } };
  return x;
}
const FICHE = { name: 'Cabinet des Arcades', city: 'Angers', mainNumber: '0241000000', partner: { synapseId: 'P7', name: 'VIP Telecom' } };
const ok = (r) => assert.equal(r.ok, true, `${r.failed} : ${r.error}`);
const day = (a, b, c, d) => ({ amFrom: a, amTo: b, pmFrom: c, pmTo: d });
function plan() {
  return {
    ressources: {
      postes: [
        { id: 'p1', nom: 'Accueil Durand', numero: '101', mac: '80:5E:C0:AA:BB:01', serie: 'SN0001', modele: 'Yealink T54W', email: 'accueil@cabinet.test', mobile: '06 11 22 33 44', raccourcis: [{ nom: 'Taxi', numero: '02 41 55 55 55' }] },
        { id: 'p2', nom: 'Docteur Lefevre', numero: '102', sda: '02 41 00 00 02', mac: '80:5E:C0:AA:BB:02', serie: 'SN0002', modele: 'Yealink T46U', blf: ['p1'] },
        { id: 'p3', nom: 'Atelier Sud', numero: '103', mac: '80:5E:C0:DD:00:01', combine: 1, ipui: '0328D3C1A2', modele: 'W73H', serie: 'SNCOMB' },
      ],
      calendriers: [{ id: 'c1', nom: 'Bureaux', semaine: { mon: day('09:00', '12:00', '14:00', '18:00'), tue: day('09:00', '12:00', '14:00', '18:00') }, feries: 'Oui', fermetures: '24/12 au 31/12' }],
      annonces: [{ id: 'a1', nom: 'Fermeture', statut: 'À enregistrer' }],
    },
    blocs: [
      { id: 'n', type: 'numero', nom: 'Standard', data: { numeros: '02 41 00 00 00' }, x: 0, y: 0 }, { id: 'h', type: 'horaires', nom: 'Horaires', data: { calendrier: 'c1' }, x: 280, y: 0 },
      { id: 's', type: 'svi', nom: 'Menu', data: { touches: ['1', '2'] }, x: 560, y: 0 }, { id: 'g', type: 'groupe', nom: 'Equipe', data: { membres: ['p1', 'p2'], strategie: 'Simultanée', sonnerie: 25, numero: '600' }, x: 840, y: 0 },
      { id: 'f', type: 'file', nom: 'Attente', data: { agents: ['p1', 'p3'], strategie: 'Le moins d’appels', attenteMax: 300, numero: '700' }, x: 840, y: 200 },
      { id: 'mg', type: 'messagerie', nom: 'Messagerie', data: { boite: 'Générale', email: 'secretariat@cabinet.test' }, x: 1100, y: 0 },
      { id: 'an', type: 'annonce', nom: 'Fermé', data: { annonce: 'a1', ensuite: 'Raccrocher' }, x: 560, y: 300 },
    ],
    liens: [['n', 'suite', 'h'], ['h', 'ouvert', 's'], ['h', 'ferme', 'an'], ['s', 'touche_1', 'g'], ['s', 'touche_2', 'f'], ['g', 'pas_reponse', 'mg']].map(([source, sortie, cible], i) => ({ id: `l${i}`, source, sortie, cible })),
  };
}
const site = (p = plan()) => [{ id: 'commun', nom: 'Siège', plan: p, equipements: [{ mac: '80:5E:C0:DD:00:01', serie: 'SNBORNE', modele: 'Yealink W70B', role: 'borne' }] }];
const uid = (x, who) => x.T().S.db.users.find((u) => `${u.firstname} ${u.lastname}` === who).uuid;

test('un client envoyé par Synapse : brouillon, publication, téléphones, RPS, touches', async () => {
  const x = await setup();
  const r = await x.send(site());
  assert.equal(r.cree, true); assert.equal(r.enService, false); assert.ok(r.brouillon, 'arrive en brouillon');
  assert.equal(r.trunk, false, 'reste le trunk'); assert.deepEqual(r.aPreparer.map((d) => d.mac), ['80:5e:c0:aa:bb:01', '80:5e:c0:aa:bb:02', '80:5e:c0:dd:00:01']);
  assert.equal(x.T().S.db.users.length, 0, 'rien en service avant « Publier »');
  assert.match((await x.conf()).extra[0], /Téléphones venus de Synapse : Accueil Durand/);
  ok(await x.publish());
  assert.deepEqual(x.T().devices.map((d) => [d.mac, d.sn]), [['80:5e:c0:aa:bb:01', 'SN0001'], ['80:5e:c0:aa:bb:02', 'SN0002'], ['80:5e:c0:dd:00:01', 'SNBORNE']]);
  assert.deepEqual([...x.rps].sort(), [['80:5e:c0:aa:bb:01', 'SN0001'], ['80:5e:c0:aa:bb:02', 'SN0002'], ['80:5e:c0:dd:00:01', 'SNBORNE']], 'le RPS reçoit la série de la borne, pas du combiné');
  for (const d of x.T().devices) assert.ok(x.F.configs[`telora-${d.id}`].raw_config.admin_password, 'mot de passe propre au poste');
  const borne = x.T().devices[2];
  assert.deepEqual(x.F.configs[`telora-${borne.id}`].raw_config.X_telora_dect.handsets, [{ model: 'W73H', ipui: '0328D3C1A2' }]);
  // Touches : les collègues puis les raccourcis ; la liste choisie dans la collecte ; rien sur un combiné
  const keys = x.T().funckeys, id = (w) => x.T().S.db.users.find((u) => u.uuid === uid(x, w)).id;
  assert.deepEqual(Object.values(keys[uid(x, 'Accueil Durand')]).map((k) => [k.blf, k.destination.user_id ?? k.destination.exten]), [[true, id('Docteur Lefevre')], [true, id('Atelier Sud')], [false, '0241555555']]);
  assert.deepEqual(Object.values(keys[uid(x, 'Docteur Lefevre')]).map((k) => k.destination.user_id), [id('Accueil Durand')]);
  assert.equal(keys[uid(x, 'Atelier Sud')], undefined);
  // Synapse relit : rien n'a changé
  const s = await x.sync.read('42');
  assert.deepEqual(s.changements, []); assert.deepEqual(s.sites[0].plan, plan()); assert.equal(s.finition, null);
  assert.deepEqual(s.telephones.map((t) => t.ext), ['101', '102', '103']);
  // Renvoi sans changement : aucun brouillon, aucun doublon
  const again = await x.send(site());
  assert.equal(again.brouillon, null); assert.equal(again.cree, false); assert.deepEqual(again.gardes, []);
  assert.equal(x.T().S.db.users.length, 3); assert.equal(x.F.tenants.size, 1);
});

test('un changement publié dans Telora revient dans le plan de Synapse, et y reste', async () => {
  const x = await setup(); await x.send(site()); ok(await x.publish());
  await x.edit((D) => {
    const u = D.users.find((y) => y.ext === '102').key; D.uo[u].who = 'Docteur Martin'; D.uo[u].mob = '0699999999';
    D.grp[0].ring = 40; D.grp[0].name = 'Médecins'; D.hor[0].days[0] = [[8, 12], [13.5, 19]]; D.hor[0].exc = [];
    D.svi[0].keys.push({ k: '3', d: { t: 'user', id: u } }); D.plan.closed = { t: 'vm', id: D.vm.find((v) => v.kind === 'grp').id };
    D.grp.push({ id: 'new-g-x', name: 'Atelier', ext: '601', strat: 'all', ring: 20, members: [D.users.find((y) => y.ext === '103').key], vm: '', moh: '', over: null });
    D.svi[0].keys.push({ k: '4', d: { t: 'grp', id: 'new-g-x' } });
    D.nums.push({ id: 'new-n-x', num: '02 41 00 00 09', type: 'Atelier', d: { t: 'grp', id: 'new-g-x' } });
  });
  assert.deepEqual((await x.sync.read('42')).changements, [], 'pas avant d’être publié');
  ok(await x.publish());
  const s = await x.sync.read('42'), P = s.sites[0].plan;
  assert.deepEqual(s.aFaire, [], 'tout a pu être représenté');
  assert.equal(P.ressources.postes[1].nom, 'Docteur Martin'); assert.equal(P.ressources.postes[1].mobile.replace(/\D/g, ''), '0699999999');
  const g = P.blocs.find((b) => b.id === 'g'); assert.deepEqual([g.nom, g.data.sonnerie], ['Médecins', 40]);
  assert.deepEqual(P.ressources.calendriers[0].semaine.mon, day('08:00', '12:00', '13:30', '19:00')); assert.equal(P.ressources.calendriers[0].fermetures, undefined);
  const to = (src, sortie) => P.blocs.find((b) => b.id === P.liens.find((l) => l.source === src && l.sortie === sortie)?.cible);
  assert.equal(to('s', 'touche_3').data.poste, 'p2'); assert.equal(to('h', 'ferme').id, 'mg');
  assert.equal(to('s', 'touche_4').nom, 'Atelier'); assert.deepEqual(to('s', 'touche_4').data.membres, ['p3']);
  const num = P.blocs.find((b) => b.type === 'numero' && /09$/.test(b.data.numeros)); assert.equal(to(num.id, 'suite').nom, 'Atelier');
  assert.equal(P.blocs.find((b) => b.id === 's').x, 560, 'la mise en page ne bouge pas');
  // Synapse enregistre ce plan et le renvoie : les deux côtés sont d'accord, rien à publier
  const r = await x.send(site(P));
  assert.equal(r.brouillon, null);
  const s2 = await x.sync.read('42'); assert.deepEqual(s2.changements, []); assert.deepEqual(s2.sites[0].plan, P);
  // Et un changement côté Synapse sur le groupe né dans Telora modifie bien ce groupe, sans le recréer
  const P2 = J(P); P2.blocs.find((b) => b.nom === 'Atelier' && b.type === 'groupe').data.sonnerie = 33;
  await x.send(site(P2)); const c = await x.conf();
  assert.equal(c.draft.grp.length, 2); assert.equal(c.draft.grp.find((y) => y.name === 'Atelier').ring, 33);
  ok(await x.publish()); assert.deepEqual((await x.sync.read('42')).changements, []);
});

test('changements des deux côtés : seuls les réglages touchés bougent, Telora garde la main', async () => {
  const x = await setup(); await x.send(site()); ok(await x.publish());
  // Brouillon en cours dans Telora : Telora change la durée de sonnerie, Synapse la durée et le nom
  await x.edit((D) => { D.grp[0].ring = 50; });
  const P = plan(); const g = P.blocs.find((b) => b.id === 'g'); g.data.sonnerie = 10; g.nom = 'Standardistes';
  P.ressources.postes.push({ id: 'p4', nom: 'Nouveau Venu', numero: '104', sansAppareil: 'Oui' }); g.data.membres.push('p4');
  const r = await x.send(site(P));
  assert.deepEqual(r.gardes, ['Groupe Equipe : durée de sonnerie']);
  let c = await x.conf();
  assert.deepEqual([c.draft.grp[0].ring, c.draft.grp[0].name, c.draft.grp[0].members.length], [50, 'Standardistes', 3]);
  // L'écran resté ouvert ne peut pas écraser ce que Synapse vient d'écrire
  await assert.rejects(x.cfg.saveDraft(Q, x.id, c.draft, new Date(0).toISOString()), (e) => e.getStatus() === 409);
  ok(await x.publish());
  const s = await x.sync.read('42');
  assert.deepEqual(s.changements, ['Groupe Standardistes : durée de sonnerie']);
  assert.equal(s.sites[0].plan.blocs.find((b) => b.id === 'g').data.sonnerie, 50);
  // Envoyer sans avoir relu est refusé : Synapse doit d'abord reprendre ce changement
  await assert.rejects(x.sync.send('42', { ...FICHE, sites: site(P), rev: 'vieux' }, ''), (e) => e.getResponse().code === 'RELIRE');
});

test('valeur de Synapse refusée dans Telora avant de publier : elle revient à Synapse', async () => {
  const x = await setup(); await x.send(site()); ok(await x.publish());
  const P = plan(); P.blocs.find((b) => b.id === 'g').data.sonnerie = 10; await x.send(site(P));
  await x.edit((D) => { D.grp[0].ring = 25; D.grp[0].name = 'Autre'; }); ok(await x.publish());
  const g = (await x.sync.read('42')).sites[0].plan.blocs.find((b) => b.id === 'g'); assert.deepEqual([g.data.sonnerie, g.nom], [25, 'Autre']);
});

test('retrait d’un poste dans Synapse, remplacement d’un téléphone, série ajoutée', async () => {
  const x = await setup(); await x.send(site()); ok(await x.publish());
  // Série seule : envoyée au RPS tout de suite, sans brouillon
  const P = plan(); P.ressources.postes[0].serie = 'SN0001B'; x.rps.length = 0;
  const r = await x.send(site(P)); await x.idle();
  assert.equal(r.brouillon, null); assert.deepEqual(x.rps, [['80:5e:c0:aa:bb:01', 'SN0001B']]);
  // Autre téléphone : attend « Publier »
  P.ressources.postes[0].mac = '80:5E:C0:AA:BB:09'; P.ressources.postes[0].serie = 'SN0009';
  const r2 = await x.send(site(P)); assert.ok(r2.brouillon); assert.ok(x.T().devices.every((d) => d.mac !== '80:5e:c0:aa:bb:09'));
  ok(await x.publish());
  const s = await x.sync.read('42'); assert.deepEqual(s.changements, []); assert.equal(s.telephones.find((t) => t.ext === '101').mac, '80:5e:c0:aa:bb:09');
  assert.deepEqual(x.rps.at(-1), ['80:5e:c0:aa:bb:09', 'SN0009']);
  // Poste retiré
  const P3 = J(s.sites[0].plan); P3.ressources.postes = P3.ressources.postes.filter((p) => p.id !== 'p3'); P3.blocs.find((b) => b.id === 'f').data.agents = ['p1'];
  await x.send(site(P3)); ok(await x.publish());
  assert.deepEqual(x.T().S.db.users.map((u) => u.firstname), ['Accueil', 'Docteur']); assert.deepEqual((await x.sync.read('42')).changements, []);
});

test('téléphone remplacé dans Telora : la collecte reçoit la nouvelle MAC', async () => {
  const x = await setup(); await x.send(site()); ok(await x.publish());
  const d = x.T().devices[1]; Object.assign(d, { mac: '80:5e:c0:aa:bb:77', sn: 'SN0077' });
  const p = (await x.sync.read('42')).sites[0].plan.ressources.postes[1];
  assert.deepEqual([p.mac, p.serie], ['80:5E:C0:AA:BB:77', 'SN0077']);
});

test('publication arrêtée en route : reprise sans doublon, et rien ne remonte avant la fin', async () => {
  const x = await setup(); await x.send(site());
  x.T().S.failOn = (m, p) => m === 'POST' && p === '/confd/1.1/incalls';
  assert.equal((await x.cfg.publish(Q, x.id, [], '')).ok, false);
  let s = await x.sync.read('42'); assert.equal(s.incomplet, true); assert.deepEqual(s.changements, []);
  const P = plan(); P.blocs.find((b) => b.id === 'g').data.sonnerie = 12; await x.send(site(P));
  x.T().S.failOn = null; ok(await x.publish());
  s = await x.sync.read('42'); assert.equal(s.incomplet, false); assert.deepEqual(s.changements, []);
  assert.equal(x.T().S.db.users.length, 3); assert.equal(x.T().S.db.groups.length, 1); assert.equal(x.T().S.db.groups[0].timeout, 12);
});

test('client déjà fait dans Telora : jamais écrasé', async () => {
  const x = await setup();
  const r = await x.send(site()); ok(await x.publish());
  await x.db.synapseLink.deleteMany({ where: { clientId: r.clientId } });
  const r2 = await x.sync.send('42', { ...FICHE, city: 'Cholet', sites: site() }, '');
  assert.equal(r2.plan, false); assert.match(r2.points[0], /pas été remplacé/); assert.equal((await x.db.client.findUnique({ where: { id: r.clientId } })).city, 'Cholet');
  assert.deepEqual((await x.sync.list()).clients, []);
});

test('brouillon préparé à la main : demandé avant de le remplacer ; fiche corrigée dans Telora : gardée', async () => {
  const x = await setup();
  const r = await x.send(site());
  await x.db.synapseLink.deleteMany({ where: { clientId: r.clientId } });
  await assert.rejects(x.sync.send('42', { ...FICHE, sites: site() }, ''), (e) => e.getResponse().code === 'BROUILLON');
  assert.equal((await x.sync.send('42', { ...FICHE, sites: site(), remplacer: true }, '')).plan, true);
  await x.db.client.update({ where: { id: r.clientId }, data: { city: 'Angers Nord' } });
  await x.send(site()); assert.equal((await x.db.client.findUnique({ where: { id: r.clientId } })).city, 'Angers Nord');
  await x.send(site(), { city: 'Cholet' }); assert.equal((await x.db.client.findUnique({ where: { id: r.clientId } })).city, 'Cholet');
  const l = await x.sync.list(); assert.equal(l.clients[0].synapseId, '42');
});
