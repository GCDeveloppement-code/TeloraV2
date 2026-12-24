// Modèles d'installation : contrôle, pose dans le brouillon, publication, enregistrement depuis un client.
// Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../dist/config/templates.js');
const { TemplatesService } = require('../dist/config/templates.service.js');
const { ConfigService } = require('../dist/config/config.service.js');
const { AdminService } = require('../dist/settings/admin.service.js');
const { callDefaults } = require('../dist/config/call-defaults.js');
const { isEmergency } = require('../dist/common/emergency.js');
const S = require('../dist/settings/store.js');
const { fakeAdminDb, fakeWazoGlobal } = require('./fake-admin.js');

const GC = { id: 'u', name: 'Quentin', kind: 'GC' }, PART = { id: 'p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };
const J = (o) => JSON.parse(JSON.stringify(o));
const st = (n) => (e) => e.getStatus?.() === n;
const BLANK = { grp: [], files: [], svi: [], vm: [], snd: [], nums: [], plan: { open: null, closed: null, hor: 'new-h-bureaux' }, hor: [{ id: 'new-h-bureaux', name: 'Bureaux', days: [[], [], [], [], [], [], []], hol: [], exc: [] }], users: [], uo: {}, xu: [], hid: [] };
const opt = (o = {}) => ({ client: 'Cabinet Martin', mainNumber: '0241000000', people: [], wire: true, from: 100, defaults: callDefaults(null), tag: 'aa', ...o });
const crew = (t) => t.roles.flatMap((r) => Array.from({ length: r.n || 1 }, (_, i) => ({ who: `${r.name} ${i + 1}`, role: r.id })));
const tpl = (id) => T.DEFAULT_TEMPLATES.find((t) => t.id === id);
beforeEach(() => S.forgetAll());

// Chaque lien du brouillon mène à un élément qui existe.
function coherent(D) {
  const has = { grp: D.grp, files: D.files, svi: D.svi, vm: D.vm }, keys = new Set([...D.users.map((u) => u.key), ...D.xu.map((x) => x.key)]);
  const ok = (d) => { if (!d || ['hang', 'ext', 'plan', 'snd'].includes(d.t)) return; assert.ok(d.t === 'user' ? keys.has(d.id) : has[d.t].some((x) => x.id === d.id), JSON.stringify(d)); };
  D.grp.forEach((g) => { ok(g.over); g.members.forEach((k) => assert.ok(keys.has(k))); }); D.files.forEach((q) => { ok(q.over); q.agents.forEach((k) => assert.ok(keys.has(k))); });
  D.svi.forEach((i) => { i.keys.forEach((k) => ok(k.d)); ok(i.timeout); ok(i.invalid); }); ok(D.plan.open); ok(D.plan.closed); D.nums.forEach((n) => ok(n.d));
  assert.ok(D.hor.some((h) => h.id === D.plan.hor));
  const ids = [...D.grp, ...D.files, ...D.svi, ...D.vm, ...D.hor, ...D.nums].map((x) => x.id); assert.equal(new Set(ids).size, ids.length, 'identifiants uniques');
  const ext = [...D.xu, ...D.grp, ...D.files, ...D.svi, ...D.vm.filter((v) => v.kind === 'grp')].map((x) => x.ext).filter(Boolean);
  assert.equal(new Set(ext).size, ext.length, `numéros uniques : ${ext}`); ext.forEach((e) => assert.ok(!isEmergency(e), e));
}

function setup(client = {}) {
  let n = 100; const calls = [], log = [], db = fakeAdminDb(), s = { draft: null, versions: [] };
  const wazo = { get: async (p) => ({ items: p.startsWith('/confd/1.1/contexts') ? [{ id: 9, name: 'ctx', type: 'internal', user_ranges: [], group_ranges: [], queue_ranges: [], conference_room_ranges: [], incall_ranges: [] }] : [], lines: [{ id: 1 }], extensions: [] }), put: async (p, b) => { calls.push(['PUT', p, b]); }, call: async (m, p) => { calls.push([m, p]); },
    post: async (p, b) => { calls.push(['POST', p, b]); n++; return { ...b, id: n, uuid: `00000000-0000-4000-8000-000000000${n}` }; } };
  const c = { id: 'c1', name: 'Cabinet Martin', wazoTenantUuid: 'T', wazoContext: 'ctx', mainNumber: '02 41 00 00 00', meta: {}, ...client };
  const prisma = Object.assign(db, { client: { ...db.client, update: async ({ data }) => Object.assign(c, J(data)), findUniqueOrThrow: async () => c },
    configDraft: { findUnique: async () => s.draft && { data: J(s.draft) }, upsert: async ({ update }) => { s.draft = J(update.data); }, update: async ({ data }) => { s.draft = J(data.data); }, deleteMany: async () => { s.draft = null; } },
    configVersion: { findMany: async () => [], create: async ({ data }) => { s.versions.push(J(data)); return {}; } }, closure: { findFirst: async () => null } });
  const audit = { log: async (e) => { log.push(e); } }, clients = { get: async () => c, postes: async () => [] };
  const cfg = new ConfigService(prisma, wazo, audit, clients);
  return { s, calls, log, cfg, svc: new TemplatesService(cfg, clients, new AdminService(prisma, audit, {}, fakeWazoGlobal().wazo), audit) };
}

test('modèles : chaque modèle d’origine se pose sans lien cassé ni numéro en double', () => {
  for (const t of T.DEFAULT_TEMPLATES) {
    const D = T.applyTemplate(t, BLANK, opt({ people: crew(t) }));
    coherent(D);
    assert.equal(D.xu.length, crew(t).length); assert.ok(D.xu.every((x) => D.vm.some((v) => v.owners[0] === x.key && v.kind === 'perso')));
    assert.ok([...D.grp.map((g) => g.members), ...D.files.map((q) => q.agents)].every((m) => m.length), `${t.l} : personne n’est oublié`);
    assert.deepEqual(D.nums.map((x) => [x.num, x.d.t]), [['02 41 00 00 00', 'plan']]);
    assert.equal(D.hor.length, 1); assert.equal(D.hor[0].id, 'new-h-bureaux', 'la ligne provisoire est remplie, pas doublée');
    assert.ok(D.plan.open && D.plan.closed); assert.equal(D.tpl.l, t.l);
    assert.equal(D.tpl.todo.length, t.svi.length, 'une annonce à enregistrer par menu');
    coherent(T.applyTemplate(t, D, opt({ people: crew(t), tag: 'bb' })));
  }
  assert.deepEqual(BLANK.grp, [], 'la base n’est pas modifiée');
});

test('modèles : numéros choisis gardés, pris ou d’urgence refusés, urgences sautées', () => {
  const t = tpl('bureau'), go = (people, o) => T.applyTemplate(t, BLANK, opt({ people, ...o }));
  assert.deepEqual(go([{ who: 'A', role: 'equipe' }, { who: 'B', role: 'equipe', ext: '100' }, { who: ' ', role: 'equipe' }]).xu.map((x) => [x.who, x.ext]), [['A', '101'], ['B', '100']]);
  assert.throws(() => go([{ who: 'A', role: '', ext: '120' }, { who: 'B', role: '', ext: '120' }]), /120 est déjà pris/);
  assert.throws(() => go([{ who: 'A', role: '', ext: '112' }]), /urgence/);
  assert.throws(() => go([{ who: 'A', role: 'zz' }]), /Rôle inconnu/);
  assert.throws(() => go([{ key: 'zz', role: 'equipe' }]), /introuvable/);
  coherent(go(Array.from({ length: 30 }, (_, i) => ({ who: `P${i}`, role: 'equipe' }))));
});

test('modèles : le chemin d’appel d’un client déjà réglé ne bouge que si c’est demandé', () => {
  const base = { ...J(BLANK), users: [{ key: 'k1', who: 'Léa', ext: '100', model: '', st: '', email: '' }], hor: [{ id: 'h1', name: 'Actuels', days: [[[9, 12]], [], [], [], [], [], []], hol: [], exc: [] }], plan: { hor: 'h1', open: { t: 'user', id: 'k1' }, closed: { t: 'hang' } }, nums: [{ id: 'n1', num: '02 41 00 00 00', type: '', d: { t: 'user', id: 'k1' } }] };
  const people = [{ key: 'k1', role: 'secretariat' }, { who: 'Dr B', role: 'praticien' }];
  const a = T.applyTemplate(tpl('cabinet'), base, opt({ people, wire: false }));
  assert.deepEqual([a.plan, a.hor, a.nums], [base.plan, base.hor, base.nums]); coherent(a);
  assert.deepEqual(a.grp[0].members, ['k1']); assert.equal(a.xu[0].ext, '101'); assert.equal(a.vm.filter((v) => v.kind === 'perso').length, 1, 'pas de seconde messagerie pour Léa');
  const b = T.applyTemplate(tpl('cabinet'), base, opt({ people }));
  assert.equal(b.plan.open.t, 'svi'); assert.deepEqual(b.hor[0], base.hor[0], 'les anciens horaires restent'); assert.equal(b.hor.length, 2); assert.equal(b.nums.length, 1); coherent(b);
});

test('modèles : contrôle des saisies', () => {
  const bad = (f, re) => { const l = J(T.DEFAULT_TEMPLATES); f(l); assert.throws(() => T.checkTemplates(l), re); };
  assert.deepEqual(T.checkTemplates(J(T.DEFAULT_TEMPLATES)), T.DEFAULT_TEMPLATES);
  bad((l) => { l[1].l = l[0].l; }, /deux modèles/); bad((l) => { l[0].l = ''; }, /Nom du modèle/);
  bad((l) => { l[1].grp.shift(); }, /destination introuvable/); bad((l) => { l[1].roles.shift(); }, /rôle inconnu/);
  bad((l) => { l[0].grp[0].over = { t: 'grp', id: 'tous' }; }, /même endroit/); bad((l) => { l[0].hor.days[0] = [[9, 12], [11, 14]]; }, /tranches/);
  bad((l) => { l[1].svi[0].keys[1].k = '1'; }, /touche/); bad((l) => { l[0].plan.open = { t: 'ext', num: '15' }; }, /externe/);
  assert.throws(() => T.checkTemplates('x')); assert.throws(() => T.checkTemplates([null]));
});

test('modèles : un partenaire n’y a pas accès', async () => {
  const x = setup();
  assert.throws(() => x.svc.list(PART), st(403));
  await assert.rejects(x.svc.apply(PART, 'c1', { template: 'cabinet', people: [], wire: true }, ''), st(403));
  await assert.rejects(x.svc.save(PART, 'c1', { name: 'x' }, ''), st(403));
  await assert.rejects(x.svc.apply(GC, 'c1', { template: 'zz', people: [], wire: true }, ''), st(404));
  await assert.rejects(x.svc.apply(GC, 'c1', { template: 'cabinet', people: [{ who: 'A', role: '', ext: '15' }], wire: true }, ''), st(400));
  assert.equal(x.s.draft, null);
});

test('modèles : posé puis publié, tout est créé dans Wazo et rien n’y part avant', async () => {
  for (const t of T.DEFAULT_TEMPLATES) {
    const x = setup();
    await x.svc.apply(GC, 'c1', { template: t.id, people: crew(t), wire: true }, '');
    assert.deepEqual(x.calls, [], 'brouillon seulement');
    const r = await x.cfg.publish(GC, 'c1', [], '');
    assert.equal(r.ok, true, `${t.l} : ${r.failed} ${r.error}`);
    const made = (p) => x.calls.filter((c) => c[0] === 'POST' && c[1].split('?')[0] === p).length;
    assert.deepEqual([made('/confd/1.1/users'), made('/confd/1.1/groups'), made('/confd/1.1/queues'), made('/confd/1.1/ivr'), made('/confd/1.1/schedules')], [crew(t).length, t.grp.length, t.files.length, t.svi.length, 1], t.l);
    assert.ok(!x.calls.some((c) => c[0] === 'DELETE'), 'rien n’est supprimé');
    assert.ok(!JSON.stringify(x.calls).includes('new-'), 'aucun identifiant provisoire envoyé');
    assert.equal(x.s.versions[0].snapshot.tpl, undefined, 'la liste à reprendre ne reste pas dans la version');
  }
});

test('modèles : enregistrer un client comme modèle ne garde ni nom ni numéro', async () => {
  const x = setup();
  await x.svc.apply(GC, 'c1', { template: 'ecole', people: [{ who: 'Zoé Secret', role: 'secretariat', ext: '177' }, { who: 'Paul Secret', role: 'direction' }, { who: 'Ana Secret', role: 'vie' }], wire: true }, '');
  x.s.draft.svi[0].greet = 'son1'; x.s.draft.svi[0].keys[0].d = { t: 'snd', id: 'son1' }; x.s.draft.svi[0].keys[3].d = { t: 'user', id: x.s.draft.xu[1].key };
  const r = await x.svc.save(GC, 'c1', { name: 'Collège' }, '');
  assert.deepEqual(r.dropped, ['Menu Accueil, touche 1']);
  const m = x.svc.list(GC).find((t) => t.id === r.id);
  assert.equal(m.l, 'Collège'); assert.ok(!/Secret|177|son1|0241/.test(JSON.stringify(m)));
  assert.equal(m.grp.length, 3); assert.equal(m.roles.length, 3); assert.equal(m.svi[0].keys[3].d.t, 'role');
  const D = T.applyTemplate(m, BLANK, opt({ people: crew(m) })); coherent(D); assert.equal(D.svi[0].keys[3].d.t, 'user');
  await assert.rejects(x.svc.save(GC, 'c1', { name: 'Collège' }, ''), st(400));
  await x.svc.save(GC, 'c1', { name: 'Collège 2', replace: r.id }, '');
  assert.deepEqual(x.svc.list(GC).map((t) => t.l), ['Bureau simple', 'Cabinet', 'École', 'EHPAD', 'Commerce', 'Collège 2']);
});
