// Bouton « Telora » de Synapse : conversion du plan d'appels en brouillon,
// import complet (partenaire, client, brouillon) et clé de service.
// Lancer après `npm run build`.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { convertPlans, normMac } = require('../dist/sync/synapse-plan.js');
const { SyncService } = require('../dist/sync/sync.service.js');
const { SyncKeyGuard } = require('../dist/sync/sync-key.guard.js');
const { DirectoryService } = require('../dist/clients/directory.service.js');
const { planSteps } = require('../dist/config/wazo-config.js');
const { fakeDirectory } = require('./fake-directory.js');

const H = (a, b, c, d) => ({ amFrom: a, amTo: b, pmFrom: c, pmTo: d });
// Cabinet sur deux sites : un standard avec horaires, SVI, groupe, file, messageries.
function plans() {
  const siege = {
    ressources: {
      postes: [
        { id: 'p1', nom: 'Accueil', numero: '101', mac: '80-5E-C0-AA-BB-01', modele: 'Yealink T54W', email: 'accueil@cabinet.fr' },
        { id: 'p2', nom: 'Dr Lefèvre', numero: '102', sda: '02 41 00 00 02', mac: '805ec0aabb02' },
        { id: 'p3', nom: 'Compta', numero: '103', sansAppareil: 'Oui' },
      ],
      calendriers: [{ id: 'c1', nom: 'Bureaux', semaine: { mon: H('09:00', '12:00', '14:00', '18:00'), fri: H('09:00', '12:00', '14:00', '17:00') }, feries: 'Oui', fermetures: '24/12 au 26/12\nn’importe quoi' }],
      annonces: [{ id: 'a1', nom: 'Fermeture', texte: 'Le cabinet est fermé.' }, { id: 'a2', nom: 'Menu', texte: 'Tapez 1…' }],
    },
    blocs: [
      { id: 'n', type: 'numero', nom: 'Standard', data: { numeros: '02 41 00 00 00' } },
      { id: 'h', type: 'horaires', data: { calendrier: 'c1' } },
      { id: 's', type: 'svi', nom: 'Menu', data: { annonce: 'a2', touches: ['1', '2'] } },
      { id: 'g', type: 'groupe', nom: 'Médecins', data: { membres: ['p1', 'p2'], strategie: 'Cascade', sonnerie: 25, numero: '600' } },
      { id: 'mg', type: 'messagerie', nom: 'Messagerie générale', data: { boite: 'Générale', email: 'secretariat@cabinet.fr' } },
      { id: 'pc', type: 'poste', data: { poste: 'p3' } },
      { id: 'mc', type: 'messagerie', data: { boite: 'Poste', poste: 'p3' } },
      { id: 'f', type: 'file', nom: 'Attente', data: { agents: ['p1'], strategie: 'Le moins d’appels', attenteMax: 300, annoncePosition: 'Oui' } },
      { id: 'r', type: 'renvoi_externe', data: { numero: '06 12 34 56 78' } },
      { id: 'an', type: 'annonce', data: { annonce: 'a1', ensuite: 'Raccrocher' } },
      { id: 'cf', type: 'conference', data: { numero: '800' } },
    ],
    liens: [
      ['n', 'suite', 'h'], ['h', 'ouvert', 's'], ['h', 'ferme', 'an'], ['s', 'touche_1', 'g'], ['s', 'touche_2', 'pc'], ['s', 'pas_saisie', 'f'],
      ['g', 'pas_reponse', 'mg'], ['pc', 'non_reponse', 'mc'], ['f', 'debordement', 'r'],
    ].map(([source, sortie, cible], i) => ({ id: `l${i}`, source, sortie, cible })),
  };
  const annexe = {
    ressources: { postes: [{ id: 'q1', nom: 'Doublon', numero: '101' }, { id: 'q2', nom: 'Annexe', numero: '201', mac: 'pas-une-mac' }], calendriers: [], annonces: [] },
    blocs: [{ id: 'n2', type: 'numero', data: { numeros: '02 41 99 99 99' } }, { id: 'p', type: 'poste', data: { poste: 'q2' } }],
    liens: [{ id: 'x', source: 'n2', sortie: 'suite', cible: 'p' }],
  };
  return [{ id: '12', nom: 'Siège', plan: siege }, { id: '13', nom: 'Annexe', plan: annexe }];
}
const BASE = { grp: [], files: [], svi: [], vm: [], snd: [], nums: [], plan: { open: null, closed: null, hor: 'new-h-bureaux' }, hor: [{ id: 'new-h-bureaux', name: 'Bureaux', days: [], hol: [], exc: [] }], users: [], uo: {}, xu: [], hid: [] };

test('MAC : formats acceptés', () => {
  assert.equal(normMac('80-5E-C0-AA-BB-01'), '80:5e:c0:aa:bb:01');
  assert.equal(normMac('805ec0aabb02'), '80:5e:c0:aa:bb:02');
  assert.equal(normMac('pas-une-mac'), null);
});

test('plan Synapse à deux sites vers brouillon Telora', () => {
  const { draft: D, devices, sites, userSite, warnings } = convertPlans(plans(), BASE, '02 41 00 00 00');
  // Utilisateurs : 4, le doublon 101 de l'annexe est écarté et signalé
  assert.deepEqual(D.xu.map((u) => `${u.who}:${u.ext}`), ['Accueil:101', 'Dr Lefèvre:102', 'Compta:103', 'Annexe:201']);
  assert.ok(warnings.some((w) => /Doublon : le numéro 101 est déjà pris par Accueil/.test(w)));
  assert.deepEqual(sites, [{ id: '12', name: 'Siège' }, { id: '13', name: 'Annexe' }]);
  assert.equal(userSite['new-u-13-q2'], '13');
  assert.equal(userSite['new-u-12-p1'], '12', 'le site est gardé par Telora, pas dans le nom Wazo');
  // Téléphones : MAC normalisées, mauvaise MAC signalée
  assert.deepEqual(devices, { 'new-u-12-p1': { mac: '80:5e:c0:aa:bb:01', model: 'Yealink T54W' }, 'new-u-12-p2': { mac: '80:5e:c0:aa:bb:02', model: '' } });
  assert.ok(warnings.some((w) => /MAC « pas-une-mac » invalide/.test(w)));
  // Horaires : semaine, fériés fixes, fermetures, ligne illisible signalée
  const h = D.hor[0];
  assert.deepEqual(h.days[0], [[9, 12], [14, 18]]);
  assert.deepEqual(h.days[4], [[9, 12], [14, 17]]);
  assert.ok(h.hol.includes('25/12') && h.hol.includes('14/07'));
  assert.deepEqual(h.exc.map((x) => x.d), ['24/12', '26/12'], '25/12 déjà férié');
  assert.ok(warnings.some((w) => /« n’importe quoi » illisible/.test(w)));
  // Plan : horaires, ouvert vers le SVI, fermé raccroche (annonce à déposer)
  assert.equal(D.plan.hor, h.id);
  assert.deepEqual(D.plan.open, { t: 'svi', id: 'new-i-12-s' });
  assert.deepEqual(D.plan.closed, { t: 'hang' });
  assert.ok(warnings.some((w) => /Fermeture.*Le cabinet est fermé/.test(w)));
  // SVI, groupe, file, messageries, renvois
  const svi = D.svi[0];
  assert.deepEqual(svi.keys, [{ k: '1', d: { t: 'grp', id: 'new-g-12-g' } }, { k: '2', d: { t: 'user', id: 'new-u-12-p3' } }]);
  assert.deepEqual(svi.timeout, { t: 'files', id: 'new-q-12-f' });
  const g = D.grp[0];
  assert.deepEqual([g.strat, g.ring, g.ext, g.members], ['seq', 25, '600', ['new-u-12-p1', 'new-u-12-p2']]);
  assert.equal(D.vm.find((v) => v.id === g.over.id).email, 'secretariat@cabinet.fr');
  const q = D.files[0];
  assert.deepEqual([q.strat, q.max, q.pos, q.agents, q.over], ['few', 5, true, ['new-u-12-p1'], { t: 'ext', num: '06 12 34 56 78' }]);
  assert.ok(D.vm.some((v) => v.kind === 'perso' && v.owners[0] === 'new-u-12-p3'), 'Compta : messagerie de son poste');
  assert.ok(D.vm.some((v) => v.kind === 'perso' && v.owners[0] === 'new-u-12-p1' && v.email === 'accueil@cabinet.fr'));
  // Numéros : standard sur le plan, SDA de Dr Lefèvre, numéro de l'annexe vers son poste
  const byNum = Object.fromEntries(D.nums.map((x) => [x.num, x]));
  assert.deepEqual(byNum['02 41 00 00 00'].d, { t: 'plan' });
  assert.equal(byNum['02 41 00 00 00'].type, 'Principal');
  assert.deepEqual(byNum['02 41 00 00 02'].d, { t: 'user', id: 'new-u-12-p2' });
  assert.deepEqual(byNum['02 41 99 99 99'].d, { t: 'user', id: 'new-u-13-q2' });
  assert.ok(warnings.some((w) => /conference.*relié à aucun numéro/.test(w)), 'bloc non relié : signalé');
});

test('publication : chaque téléphone est créé puis rattaché à la ligne de son utilisateur', async () => {
  const { draft, devices } = convertPlans(plans(), BASE, null);
  const calls = [];
  const w = {
    get: async (p) => { calls.push(['GET', p]); if (p.startsWith('/confd/1.1/users/')) return { lines: [{ id: 55 }] }; if (p.startsWith('/confd/1.1/lines/')) return { device_id: null }; return { items: [] }; },
    post: async (p, b) => { calls.push(['POST', p, b]); return { id: 'dev-' + b.mac, uuid: 'u', name: 'ctx' }; },
    put: async (p) => { calls.push(['PUT', p]); }, call: async () => {},
  };
  const ctx = { tenant: 't', context: 'ctx', incallContext: 'in', outcallId: null, userIdByUuid: new Map(), userUuidById: new Map(), sndPath: new Map(), sndByPath: new Map(), mohName: new Map(), mohByName: new Map(),
    raw: { groups: new Map(), queues: new Map(), ivr: new Map(), vms: new Map(), users: new Map(), incalls: new Map(), schedules: new Map() } };
  const { steps, meta } = planSteps(w, BASE, draft, ctx, { devices });
  const tel = steps.filter((s) => s.l.startsWith('Téléphone'));
  assert.deepEqual(tel.map((s) => s.l), ['Téléphone de Accueil (80:5e:c0:aa:bb:01)', 'Téléphone de Dr Lefèvre (80:5e:c0:aa:bb:02)']);
  assert.ok(steps.findIndex((s) => s.l.startsWith('Téléphone')) > steps.findIndex((s) => s.l === 'Création de l’utilisateur Dr Lefèvre'), 'après la création des utilisateurs');
  await tel[0].run();
  assert.deepEqual(calls.filter((c) => c[0] !== 'GET').map((c) => c.slice(0, 2)), [['POST', '/confd/1.1/devices'], ['PUT', '/confd/1.1/lines/55/devices/dev-80%3A5e%3Ac0%3Aaa%3Abb%3A01']]);
  assert.deepEqual(meta.devices, {}, 'plus rien en attente une fois publié');
});

function importSetup() {
  const f = fakeDirectory();
  const log = [], drafts = new Map();
  f.db.configDraft = {
    findUnique: async ({ where }) => drafts.get(where.clientId) ?? null,
    upsert: async ({ where, create, update }) => drafts.set(where.clientId, { ...(drafts.get(where.clientId) ?? create), ...update }),
  };
  const audit = { log: async (e) => log.push(e) };
  let liveUsers = [];
  const wazo = { ...f.wazo, get: async (p) => (p.startsWith('/confd/1.1/users') ? { items: liveUsers } : { items: [] }) };
  const sync = new SyncService(f.db, wazo, audit, new DirectoryService(f.db, f.wazo, audit));
  return { f, sync, log, drafts, setLive: (u) => { liveUsers = u; } };
}
const body = () => ({ name: 'Cabinet des Arcades', city: 'Angers', mainNumber: '0241000000', partner: { synapseId: 'PART-7', name: 'VIP Telecom' }, sites: plans() });

test('import Synapse : partenaire, client, tenant Wazo et brouillon, rejouable', async () => {
  process.env.APP_ORIGIN = 'https://telora.test';
  const { f, sync, log, drafts, setLive } = importSetup();
  const r = await sync.importClient('CLI-42', body(), '10.0.0.1');
  assert.equal(r.created, true); assert.equal(r.draft, true);
  assert.equal(r.url, `https://telora.test/clients/${r.clientId}`);
  assert.deepEqual([f.partners.length, f.clients.length, f.tenants.size], [1, 1, 1]);
  assert.equal(drafts.get(r.clientId).updatedBy, 'Synapse');
  assert.equal(r.counts.utilisateurs, 4); assert.equal(r.counts.telephones, 2);
  assert.equal(f.clients[0].meta.sites.length, 2);
  assert.ok(log.some((e) => e.actorName === 'Synapse' && /brouillon/.test(e.action)), 'tracé au nom de Synapse');
  // Deuxième clic : même client, même tenant, brouillon remplacé
  const r2 = await sync.importClient('CLI-42', { ...body(), city: 'Cholet' }, '');
  assert.equal(r2.clientId, r.clientId); assert.equal(r2.created, false);
  assert.equal(f.tenants.size, 1, 'pas de deuxième tenant');
  assert.equal(f.clients[0].city, 'Cholet');
  assert.ok(r2.warnings[0].includes('brouillon précédent'));
  // Client déjà en service : la fiche suit Synapse, le plan n'est plus touché
  setLive([{ uuid: 'x', id: 1, firstname: 'A', lines: [] }]);
  const r3 = await sync.importClient('CLI-42', body(), '');
  assert.equal(r3.draft, false);
  assert.match(r3.warnings[0], /déjà en service/);
});

test('import Synapse : partenaire créé à la main repris par son nom', async () => {
  const { f, sync } = importSetup();
  f.partners.push({ id: 'p-main', name: 'VIP Telecom', slug: 'vip-telecom', color: '#000000', synapseId: null });
  await sync.importClient('CLI-1', body(), '');
  assert.equal(f.partners.length, 1);
  assert.equal(f.partners[0].synapseId, 'PART-7');
});

test('clé de service Synapse', () => {
  const g = new SyncKeyGuard();
  const ctx = (h) => ({ switchToHttp: () => ({ getRequest: () => ({ headers: h, ip: '1.2.3.4' }) }) });
  delete process.env.SYNAPSE_SYNC_KEY;
  assert.throws(() => g.canActivate(ctx({})), (e) => e.getStatus() === 503, 'non configurée : refus');
  process.env.SYNAPSE_SYNC_KEY = 'k'.repeat(40);
  assert.throws(() => g.canActivate(ctx({ authorization: 'Bearer mauvaise' })), (e) => e.getStatus() === 401);
  assert.throws(() => g.canActivate(ctx({})), (e) => e.getStatus() === 401);
  assert.equal(g.canActivate(ctx({ authorization: `Bearer ${'k'.repeat(40)}` })), true);
});
