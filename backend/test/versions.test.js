// Retour à une version : le brouillon rendu doit pouvoir être publié tel quel, même
// quand des éléments ont été supprimés, ajoutés ou renommés depuis.
// Lancer après `npm run build` : npm test
// Avec TELORA_TEST_DB (base jetable, migrations posées), les mêmes parcours passent sur PostgreSQL.
require('reflect-metadata');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { fakeConfd, J } = require('./fake-confd');
const { ConfigService } = require('../dist/config/config.service.js');

const Q = { id: 'u', name: 'Quentin' };
const jsonb = (x) => (Array.isArray(x) ? x.map(jsonb) : x && typeof x === 'object'
  ? Object.fromEntries(Object.keys(x).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map((k) => [k, jsonb(x[k])])) : x);
function memory(client) {
  let draft = null, n = 0; const versions = [];
  const nul = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v && v.constructor?.name === 'DbNull' ? null : v && typeof v === 'object' && !(v instanceof Date) ? jsonb(J(v)) : v]));
  return {
    client: { update: async ({ data }) => Object.assign(client, J(data)) },
    configDraft: { findUnique: async () => J(draft), upsert: async ({ create, update }) => { draft = draft ? { ...draft, ...nul(update) } : nul(create); }, deleteMany: async () => { draft = null; }, update: async ({ data }) => { Object.assign(draft, nul(data)); } },
    configVersion: {
      findMany: async ({ where }) => J([...versions].reverse().filter((v) => !where.before || v.before)).map(({ snapshot: _s, before: _b, ...v }) => v),
      findFirst: async ({ where: w }) => [...versions].reverse().find((v) => (w.id ? v.id === w.id : v.at < w.at.lt)) ?? null,
      create: async ({ data }) => { versions.push({ id: `v${++n}`, at: new Date(Date.UTC(2026, 11, 1) + n * 1000), interrupted: false, before: null, ...nul(data) }); },
      forget: async (id) => { versions.find((v) => v.id === id).before = null; },
    },
    closure: { findFirst: async () => null },
  };
}
let pg = null;
after(() => pg?.$disconnect());
async function setup() {
  const f = fakeConfd();
  let client = { id: 'c1', wazoTenantUuid: 'T', wazoContext: 'ctx', mainNumber: '02 41 87 30 12', meta: { vmOwners: { v8: ['12222222-aaaa-4aaa-8aaa-000000000001'] } } }, db;
  if (process.env.TELORA_TEST_DB) {
    const { PrismaClient, Prisma } = require('@prisma/client');
    pg ??= new PrismaClient({ datasourceUrl: process.env.TELORA_TEST_DB });
    const p = await pg.partner.create({ data: { name: `Essai ${Math.random()}`, slug: String(Math.random()), color: '#000000' } });
    const row = await pg.client.create({ data: { name: 'Essai', city: 'Cholet', partnerId: p.id, wazoTenantUuid: String(Math.random()), wazoContext: 'ctx', mainNumber: client.mainNumber, meta: client.meta } });
    client = row; db = pg;
    db.forget = (id) => pg.configVersion.update({ where: { id }, data: { before: Prisma.DbNull } });
  } else { db = memory(client); db.forget = db.configVersion.forget; }
  const audit = [];
  const cfg = new ConfigService(db, f.wazo, { log: async (e) => { audit.push(e); } }, { get: async () => (process.env.TELORA_TEST_DB ? db.client.findUnique({ where: { id: client.id } }) : client), postes: async () => [] });
  const read = () => cfg.get(Q, client.id);
  const x = { f, cfg, audit, read, forget: db.forget, id: client.id,
    async edit(fn) { const r = await read(); const D = J(r.draft ?? r.published); fn(D); await cfg.saveDraft(Q, client.id, D); return x.publish(); },
    publish: () => cfg.publish(Q, client.id, [{ s: '~', l: 'essai' }], ''),
    back: async (i, undo) => { const v = (await read()).versions[i]; return cfg.restore(Q, client.id, v.id, !!undo, ''); } };
  return x;
}
const ok = (r) => assert.equal(r.ok, true, `${r.failed} : ${r.error}`);
// Configuration comparée sans les identifiants, qui changent quand un élément est recréé.
async function picture(x) {
  const P = (await x.read()).published;
  const who = (k) => P.users.find((u) => u.key === k)?.who ?? `?${k}`;
  const d = (v) => (!v ? null : v.t === 'user' ? who(v.id) : v.id ? `${v.t}:${P[v.t].find((y) => y.id === v.id)?.name ?? '?'}` : v.t);
  const by = (l) => l.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  return { users: by(P.users.map((u) => [u.who, u.ext, P.uo[u.key]?.cid, P.uo[u.key]?.email, d(P.uo[u.key]?.fwd)])), grp: by(P.grp.map((g) => [g.name, g.ext, g.strat, g.ring, g.members.map(who), d(g.over)])),
    files: by(P.files.map((q) => [q.name, q.ext, q.max, q.agents.map(who), d(q.over)])), svi: by(P.svi.map((i) => [i.name, i.keys.map((k) => [k.k, d(k.d)]), d(i.timeout)])),
    vm: by(P.vm.map((v) => [v.name, v.kind, v.owners.map(who)])), nums: by(P.nums.map((n) => [n.num, d(n.d)])), plan: [d(P.plan.open), d(P.plan.closed)], hor: by(P.hor.map((h) => [h.name, h.days, h.hol, h.exc.map((e) => [e.d, e.l])])) };
}
const G = (D, n = 'Équipe') => D.grp.find((g) => g.name === n);

test('annuler la toute première publication : nom, poste, membres, horaires et renvois d’avant', async () => {
  const x = await setup(), was = await picture(x);
  ok(await x.edit((D) => {
    const [a, b, c] = D.users.map((u) => u.key);
    Object.assign(D.uo[b], { who: 'Benoît Martin', ext: '120', cid: '0978241787', email: 'b@ex.fr', fwd: { t: 'user', id: a } });
    Object.assign(G(D), { ring: 45, members: [c, a], over: { t: 'hang' } });
    D.files[0].agents = [a]; D.svi[0].keys = [{ k: '1', d: { t: 'user', id: a } }];
    D.hor[0].days[0] = [[10, 12]]; D.hor[0].hol = ['25/12']; D.hor[0].exc = [{ id: 'z', d: '02/01', l: 'Inventaire', mode: 'closed' }]; D.plan.open = { t: 'grp', id: D.grp[0].id };
  }));
  assert.notDeepEqual(await picture(x), was);
  assert.equal((await x.read()).versions[0].undo, true);
  const r = await x.back(0, true);
  assert.deepEqual(r.notes, []);
  ok(await x.publish());
  assert.deepEqual(await picture(x), was);
  // Déjà revenu : plus rien à publier.
  const again = await x.back(1, true);
  assert.equal(again.nothing, true);
  assert.equal((await x.read()).draft, null);
});

test('un groupe, une file, un menu et des horaires supprimés sont recréés avec leurs liens', async () => {
  const x = await setup(), was = await picture(x);
  ok(await x.edit((D) => { D.grp = []; D.files = []; D.svi = []; D.plan.open = { t: 'user', id: D.users[0].key };
    D.hor = [{ ...D.hor[0], id: 'new-h-abc', name: 'Magasin', wz: undefined }]; D.plan.hor = 'new-h-abc'; }));
  assert.equal(x.f.db.groups.length, 0);
  const r = await x.back(0, true);
  assert.deepEqual(r.notes, []);
  ok(await x.publish());
  assert.deepEqual(await picture(x), was);
  // Revenir ensuite à la version où tout était supprimé, puis de nouveau en arrière : pas de doublon.
  await x.back(1); ok(await x.publish());
  assert.equal(x.f.db.groups.length, 0);
  await x.back(0, true); ok(await x.publish());
  assert.deepEqual(await picture(x), was);
});

test('un utilisateur retiré est recréé, avec sa place dans les groupes et sa messagerie', async () => {
  const x = await setup(), was = await picture(x);
  ok(await x.edit((D) => { const k = D.users[0].key; D.hid = [k]; G(D).members = G(D).members.filter((m) => m !== k); D.vm = D.vm.filter((v) => v.kind !== 'perso').map((v) => ({ ...v, owners: [] })); }));
  assert.equal(x.f.db.users.length, 2);
  const r = await x.back(0, true);
  assert.deepEqual(r.notes, ['Anne est recréé : téléphone à attribuer de nouveau']);
  assert.deepEqual((await x.read()).draftNotes, r.notes, 'les points à connaître restent avec le brouillon');
  ok(await x.publish());
  assert.deepEqual(await picture(x), was);
  assert.deepEqual((await x.read()).draftNotes, []);
});

test('ce qui a été ajouté depuis et ne se refait pas est gardé : personne, numéro, boîte', async () => {
  const x = await setup();
  ok(await x.edit((D) => { G(D).ring = 30; }));
  ok(await x.edit((D) => {
    D.xu.push({ key: 'new-u-dd', who: 'Diane', ext: '104' }); D.vm.push({ id: 'vunew-u-dd', name: 'Diane', kind: 'perso', ext: '104', owners: ['new-u-dd'], mail: true, greet: '' }, { id: 'new-v-s', name: 'SAV', kind: 'grp', ext: '8601', owners: [], mail: false, email: '', greet: '' });
    D.grp.push({ id: 'new-g-n', name: 'Nuit', ext: '602', strat: 'all', ring: 20, members: ['new-u-dd'], vm: '', moh: 's1', over: null }, { id: 'new-g-x', name: 'Orphelin', ext: '603', strat: 'all', ring: 20, members: [], vm: '', moh: 's1', over: null });
    D.nums.push({ id: 'new-n-1', num: '02 41 00 00 01', type: 'Ligne directe', d: { t: 'grp', id: 'new-g-n' } }); G(D).ring = 60;
  }));
  const r = await x.back(1);
  assert.deepEqual(r.notes.sort(), ['Boîte vocale SAV, créée depuis : gardée', 'Diane, ajouté depuis : gardé', 'Nuit, créé depuis et encore utilisé : gardé', 'Numéro 02 41 00 00 01, ajouté depuis : gardé'].sort());
  ok(await x.publish());
  const p = await picture(x);
  assert.deepEqual(p.grp.map((g) => [g[0], g[3]]).sort(), [['Nuit', 20], ['Équipe', 30]].sort(), 'le groupe inutilisé créé depuis part, l’autre reste');
  assert.deepEqual(p.nums.find((n) => n[0] === '02 41 00 00 01'), ['02 41 00 00 01', 'grp:Nuit']);
  assert.ok(p.vm.some((v) => v[0] === 'Diane') && p.vm.some((v) => v[0] === 'SAV'));
});

test('numéro interne repris depuis par un autre groupe : libéré avant d’être rendu', async () => {
  const x = await setup(), was = await picture(x);
  ok(await x.edit((D) => { G(D).ext = '605'; }));
  ok(await x.edit((D) => { D.grp.push({ id: 'new-g-n', name: 'Nuit', ext: '601', strat: 'all', ring: 20, members: [], vm: '', moh: '', over: null }); }));
  await x.back(1, true); ok(await x.publish());
  assert.deepEqual(await picture(x), was);
});

test('poste retiré puis redonné à quelqu’un d’autre : la nouvelle personne prend la place', async () => {
  const x = await setup();
  ok(await x.edit((D) => { const k = D.users[1].key; D.hid = [k]; G(D).members = [D.users[0].key]; D.xu.push({ key: 'new-u-e', who: 'Élodie', ext: '120' }); }));
  ok(await x.edit((D) => { D.uo[D.users.find((u) => u.who === 'Élodie').key].ext = '102'; }));
  const r = await x.back(1, true);
  assert.deepEqual(r.notes, ['Bruno n’existe plus : Élodie, qui a repris le 102, prend sa place']);
  ok(await x.publish());
  assert.deepEqual((await picture(x)).grp[0][4], ['Anne', 'Élodie']);
});

test('un son supprimé depuis ne bloque pas la publication, il est signalé', async () => {
  const x = await setup();
  ok(await x.edit((D) => { G(D).over = { t: 'snd', id: 's:telora/accueil' }; D.svi[0].greet = 's:telora/accueil'; }));
  ok(await x.edit((D) => { G(D).over = null; D.svi[0].greet = ''; }));
  x.f.sounds = [];
  const r = await x.back(1);
  assert.deepEqual(r.notes, ['Groupe Équipe : la destination n’existe plus, à choisir', 'SVI Menu : le son n’existe plus, à choisir']);
  assert.equal(r.nothing, true);
});

test('publication interrompue : gardée dans les versions et annulable', async () => {
  const x = await setup(), was = await picture(x);
  x.f.failOn = (m, p) => m === 'PUT' && p.startsWith('/confd/1.1/ivr/');
  const r = await x.edit((D) => { G(D).ring = 45; D.grp.push({ id: 'new-g-n', name: 'Nuit', ext: '602', strat: 'all', ring: 20, members: [], vm: '', moh: '', over: null }); D.svi[0].name = 'Menu 2'; });
  assert.equal(r.ok, false);
  const v = (await x.read()).versions[0];
  assert.equal(v.interrupted, true); assert.equal(v.undo, true);
  assert.ok(v.changes.some((c) => c.l === 'Création du groupe Nuit'));
  x.f.failOn = null;
  await x.back(0, true); ok(await x.publish());
  assert.deepEqual(await picture(x), was);
});

test('versions d’avant cette fonction : annulables grâce à la précédente, sauf la plus ancienne', async () => {
  const x = await setup();
  ok(await x.edit((D) => { G(D).ring = 30; })); ok(await x.edit((D) => { G(D).ring = 60; }));
  for (const v of (await x.read()).versions) await x.forget(v.id);
  assert.deepEqual((await x.read()).versions.map((v) => v.undo), [true, false]);
  await assert.rejects(x.back(1, true), /pas été gardé/);
  await x.back(0, true); ok(await x.publish());
  assert.equal(x.f.db.groups[0].timeout, 30);
});

test('rien ne part dans Wazo avant « Publier », et l’action est tracée', async () => {
  const x = await setup();
  ok(await x.edit((D) => { G(D).ring = 30; }));
  x.f.log.length = 0;
  await x.back(0, true);
  assert.deepEqual(x.f.log, []);
  assert.match(x.audit.at(-1).action, /^Publication du .* annulée dans le brouillon$/);
});
