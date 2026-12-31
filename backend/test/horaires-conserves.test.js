// Horaires : la publication garde les périodes réglées dans Wazo, et une
// fermeture immédiate en cours ne devient jamais un jour férié.
// Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ConfigService } = require('../dist/config/config.service.js');

const J = (o) => JSON.parse(JSON.stringify(o));
const all = (n) => Array.from({ length: n }, (_, i) => i + 1);
const V = (id) => ({ type: 'voicemail', voicemail_id: id, voicemail_name: `Boîte ${id}` });
const exc = (days, months, s = '00:00', e = '23:59', destination = V(8)) => ({ hours_start: s, hours_end: e, week_days: all(7), month_days: days, months, destination });
const open = (s, e, wd, md = all(31), m = all(12)) => ({ hours_start: s, hours_end: e, week_days: wd, month_days: md, months: m });
// Comme jsonb : les clés reviennent triées par longueur, puis par ordre alphabétique.
const jsonb = (x) => (Array.isArray(x) ? x.map(jsonb) : x && typeof x === 'object'
  ? Object.fromEntries(Object.keys(x).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map((k) => [k, jsonb(x[k])])) : x);

function setup(exceptional, more = []) {
  const schedules = [{ id: 1, name: 'Bureaux', timezone: 'Europe/Paris', closed_destination: V(8), open_periods: [open('09:00', '18:00', [1, 2, 3, 4, 5]), ...more], exceptional_periods: exceptional },
    { id: 2, name: 'Atelier', closed_destination: V(8), open_periods: [open('08:00', '12:00', [1])], exceptional_periods: [] }];
  const incalls = [{ id: 5, destination: { type: 'group', group_id: 3 }, extensions: [{ exten: '0241873012' }], schedules: [{ id: 1 }] }];
  const puts = [];
  const find = (p) => { const m = /\/(schedules|incalls)\/(\d+)$/.exec(p); return m && (m[1] === 'schedules' ? schedules : incalls).find((x) => x.id === +m[2]); };
  const wazo = {
    async get(p) { const path = p.split('?')[0]; if (path === '/confd/1.1/schedules') return { items: J(schedules) }; if (path === '/confd/1.1/incalls') return { items: J(incalls) }; const o = find(path); return o ? J(o) : { items: [] }; },
    async put(p, b) { puts.push(p); Object.assign(find(p), J(b)); }, async post() { return { id: 9 }; }, async call() {},
  };
  const client = { id: 'c1', wazoTenantUuid: 'T', wazoContext: 'ctx', mainNumber: '02 41 87 30 12', meta: {} };
  const st = { draft: null, closure: null, versions: [] };
  const prisma = {
    client: { update: async ({ data }) => Object.assign(client, J(data)), findUniqueOrThrow: async () => client },
    configDraft: { findUnique: async () => st.draft && { data: jsonb(st.draft) }, upsert: async ({ update }) => { st.draft = J(update.data); }, deleteMany: async () => { st.draft = null; }, update: async ({ data }) => { st.draft = J(data.data); } },
    configVersion: { findMany: async () => [], findFirst: async () => st.versions.at(-1) ?? null, create: async ({ data }) => { st.versions.push({ id: `v${st.versions.length + 1}`, ...J(data) }); } },
    closure: { findFirst: async () => st.closure, create: async ({ data }) => { st.closure = { id: 'f1', ...J(data) }; }, update: async () => { st.closure = null; } },
  };
  const cfg = new ConfigService(prisma, wazo, { log: async () => {} }, { get: async () => client, postes: async () => [] });
  return { cfg, st, puts, sch: schedules[0], sch2: schedules[1] };
}
const U = { id: 'u', name: 'Q' };
async function edit(x, fn) { const D = J((await x.cfg.get(U, 'c1')).published); fn(D); await x.cfg.saveDraft(U, 'c1', D); return x.cfg.publish(U, 'c1', [], ''); }
const day = (x) => `${x.month_days.join('.')}/${x.months.join('.')} ${x.hours_start}`;

test('les périodes réglées dans Wazo survivent à un changement d’horaires', async () => {
  const conges = exc(all(31).slice(9, 20), [8]), veille = exc([24], [12], '16:00'), garde = exc([14], [7], '00:00', '23:59', V(12)), ete = open('08:00', '13:00', [6], all(31), [7, 8]);
  const x = setup([exc([25], [12]), conges, veille, garde], [ete]);
  const h = (await x.cfg.get(U, 'c1')).published.hor[0];
  assert.deepEqual(h.hol, ['25/12']);
  assert.deepEqual(h.days[5], [], 'la plage d’été n’est pas prise pour une plage de toute l’année');
  assert.deepEqual(h.wz.map((p) => [p.l, p.open, p.d?.id]), [['10 au 20 août', false, undefined], ['24 déc.', false, undefined], ['14 juil.', false, 'v12'], ['sam. juil. au août', true, undefined]]);
  assert.equal((await edit(x, (D) => { D.hor[0].days[0] = [[10, 17]]; D.hor[0].hol.push('01/05'); })).ok, true);
  for (const p of [conges, veille, garde]) assert.ok(x.sch.exceptional_periods.some((q) => JSON.stringify(q) === JSON.stringify(p)), day(p));
  assert.ok(x.sch.open_periods.some((q) => JSON.stringify(q) === JSON.stringify(ete)));
  assert.deepEqual(x.sch.exceptional_periods.map(day).sort(), ['1/5 00:00', '10.11.12.13.14.15.16.17.18.19.20/8 00:00', '14/7 00:00', '24/12 16:00', '25/12 00:00']);
});

test('une période de Wazo retirée dans Telora est bien retirée, un ancien brouillon ne retire rien', async () => {
  const x = setup([exc(all(5), [8]), exc([24], [12], '16:00')]);
  await edit(x, (D) => { const h = D.hor[0]; h.wzx = [h.wz[0].k]; h.wz = h.wz.slice(1); });
  assert.deepEqual(x.sch.exceptional_periods.map(day), ['24/12 16:00']);
  await edit(x, (D) => { delete D.hor[0].wz; D.hor[0].name = 'Siège'; });
  assert.deepEqual(x.sch.exceptional_periods.map(day), ['24/12 16:00']);
});

test('publier sans toucher aux horaires ne les réécrit pas, malgré l’ordre des clés du brouillon', async () => {
  const x = setup([exc(all(5), [8])]);
  assert.equal((await edit(x, () => {})).ok, true);
  assert.deepEqual(x.puts, []);
});

test('publier pendant une fermeture immédiate : tout rouvre, sans jour férié en trop', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 24, 14, 20) });
  const x = setup([exc([25], [12]), exc([1], [1])]);
  await x.cfg.close(U, 'c1', 'm:10080', null, '');
  assert.equal(x.sch.exceptional_periods.length, 10);
  assert.deepEqual((await x.cfg.get(U, 'c1')).published.hor[0].hol, ['25/12', '01/01']);
  await edit(x, (D) => { D.hor[0].days[0] = [[10, 17]]; D.hor[1].name = 'Atelier 2'; });
  assert.equal(x.sch.exceptional_periods.length, 10, 'toujours fermé après la publication');
  assert.equal(x.sch2.exceptional_periods.length, 0, 'l’autre jeu d’horaires n’est pas fermé');
  await assert.rejects(edit(x, (D) => { D.plan.hor = 'h2'; }), /rouvre-le/);
  await x.cfg.reopen(U, 'c1');
  assert.deepEqual(x.sch.exceptional_periods.map(day), ['25/12 00:00', '1/1 00:00'], 'Noël, pendant la fermeture, reste férié');
});

test('fermé jusqu’à réouverture manuelle : toujours fermé après des mois, puis tout rouvre', async () => {
  const x = setup([exc([25], [12]), exc(all(5), [8])]);
  await x.cfg.close(U, 'c1', 'man', null, '', { t: 'vm', id: 'v8' });
  assert.equal(x.st.closure.until, null, 'aucune réouverture automatique');
  const forever = x.sch.exceptional_periods.slice(2);
  assert.deepEqual(forever.map((p) => [p.hours_start, p.hours_end, p.week_days, p.month_days, p.months, p.destination.voicemail_id]), [['00:00', '23:59', all(7), all(31), all(12), 8]]);
  const h = (await x.cfg.get(U, 'c1')).published.hor[0];
  assert.deepEqual([h.hol, h.wz.map((p) => p.l)], [['25/12'], ['1 au 5 août']], 'la fermeture n’apparaît pas dans les horaires');
  await edit(x, (D) => { D.hor[0].days[0] = [[10, 17]]; });
  assert.equal(x.sch.exceptional_periods.length, 3, 'toujours fermé après une publication');
  await x.cfg.reopen(U, 'c1');
  assert.deepEqual(x.sch.exceptional_periods.map(day).sort(), ['1.2.3.4.5/8 00:00', '25/12 00:00']);
  await assert.rejects(x.cfg.close(U, 'c1', 'toujours', null, ''), /Durée inconnue/);
});

test('chaque numéro porte l’horaire que Wazo lui applique', async () => {
  const x = setup([]); const n = (await x.cfg.get(U, 'c1')).published.nums[0];
  assert.deepEqual(n.sch, { hor: 'h1', closed: { t: 'vm', id: 'v8' } });
});

test('fermeture exceptionnelle : l’année est gardée, et part avec la fermeture', async () => {
  const x = setup([]);
  await edit(x, (D) => { D.hor[0].exc = [{ id: 'a', d: '26/12', l: 'Pont', mode: 'closed', y: 2026 }, { id: 'b', d: '24/12', l: 'Réveillon', mode: 'am', y: 2026 }, { id: 'c', d: '02/01', l: 'Inventaire', mode: 'closed' }]; });
  const read = async () => (await x.cfg.get(U, 'c1')).published.hor[0];
  assert.deepEqual((await read()).exc.map((e) => [e.d, e.l, e.mode, e.y]), [['26/12', 'Pont', 'closed', 2026], ['24/12', 'Réveillon', 'am', 2026], ['02/01', 'Inventaire', 'closed', undefined]]);
  assert.deepEqual(x.sch.exceptional_periods.map(day), ['26/12 00:00', '24/12 12:00', '2/1 00:00'], 'Wazo reçoit les dates sans année');
  await edit(x, (D) => { D.hor[0].exc = D.hor[0].exc.filter((e) => e.y !== 2026); D.hor[0].hol = ['26/12']; });
  const h = await read();
  assert.deepEqual([h.hol, h.exc.map((e) => e.l)], [['26/12'], ['Inventaire']], 'le férié ajouté ensuite n’hérite pas de l’ancien motif');
});

test('horaires changés par le client : Wazo gardé, version annulable, brouillon suivi', async () => {
  const conges = exc(all(31).slice(9, 20), [8]), ete = open('08:00', '13:00', [6], all(31), [7, 8]);
  const x = setup([exc([25], [12]), conges], [ete]), C = { id: 'client:c1', name: 'Arcades (espace client)' }, W = (d) => [...Array(5).fill([[540, 1080]]), [], []].map((v, i) => d[i] ?? v);
  // Le technicien a un brouillon : mardi changé, le reste pas touché.
  const D = J((await x.cfg.get(U, 'c1')).published); D.hor[0].days[1] = [[7, 12]]; await x.cfg.saveDraft(U, 'c1', D, null, '');
  await x.cfg.close(U, 'c1', 'man', null, '');
  await assert.rejects(x.cfg.setWeek(C, 'c1', W({}), W({ 0: [] }), ''), /entre-temps/);
  await x.cfg.setWeek(C, 'c1', W({ 0: [[480, 725], [840, 1440]], 1: [] }), W({}), '');
  const pub = (await x.cfg.get(U, 'c1')).published.hor[0];
  assert.deepEqual([pub.days[0], pub.days[1], pub.days[2]], [[[8, 725 / 60], [14, 24]], [], [[9, 18]]]);
  for (const q of [conges, ete]) assert.ok([...x.sch.exceptional_periods, ...x.sch.open_periods].some((y) => JSON.stringify(y) === JSON.stringify(q)));
  assert.deepEqual(pub.hol, ['25/12']);
  assert.ok(x.sch.exceptional_periods.some((q) => q.month_days.length === 31 && q.months.length === 12), 'la fermeture en cours reste posée');
  assert.deepEqual(x.st.draft.hor[0].days.slice(0, 2), [[[8, 725 / 60], [14, 24]], [[7, 12]]], 'le brouillon suit, sauf le jour changé par le technicien');
  const v = x.st.versions[0];
  assert.equal(v.changes[0].l, 'Horaires Bureaux : lundi 8 h à 12 h 05 et 14 h à 24 h, mardi fermé');
  assert.deepEqual([v.before.hor[0].days[0], v.snapshot.hor[0].days[1]], [[[9, 18]], []]);
  // Un écran ouvert avant le changement n'efface pas les horaires du client.
  await assert.rejects(x.cfg.saveDraft(U, 'c1', D, null, ''), /Le client vient de changer/);
  await x.cfg.saveDraft(U, 'c1', D, null, 'v1');
  await x.cfg.setWeek(C, 'c1', W({ 0: [[480, 725], [840, 1440]], 1: [] }), W({ 0: [[480, 725], [840, 1440]], 1: [] }), '');
  assert.equal(x.st.versions.length, 1, 'rien de changé : pas de version');
});
