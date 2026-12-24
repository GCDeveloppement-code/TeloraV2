// Espace client : chiffres des appels, journal, export, à rappeler. Lancer après `npm run build`.
process.env.TZ = 'UTC'; // les heures doivent rester celles de Paris, même sur un serveur réglé autrement
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../dist/portal/metrics.js');
const { PortalCallsService, TooMany } = require('../dist/portal/portal-calls.service.js');
const { PortalService } = require('../dist/portal/portal.service.js');
const { ALL_PERMS, readPerms } = require('../dist/portal/portal.types.js');
const { serve, QUEUE } = require('./fake-cdr.js');

let id = 0;
// Un appel tel que Wazo le rend : `ring` secondes de sonnerie puis `talk` secondes de conversation.
const cdr = (start, o = {}) => {
  const at = Date.parse(start), ring = o.ring ?? 10, talk = o.talk ?? 60, ok = o.ok ?? true, out = !!o.out;
  return { id: ++id, conversation_id: o.conv ?? `c${id}`, start: new Date(at).toISOString(), answer: ok ? new Date(at + ring * 1000).toISOString() : null, end: new Date(at + (ring + (ok ? talk : 0)) * 1000).toISOString(), duration: ok ? talk : 0, answered: ok,
    call_status: o.vm ? 'voicemail' : ok ? 'answered' : 'unknown', call_direction: o.dir ?? (out ? 'outbound' : 'inbound'), source_extension: out ? '101' : o.num ?? '0611223344', source_name: out ? 'Accueil' : o.name ?? '', source_user_uuid: out ? 'u1' : null,
    requested_extension: out ? o.num ?? '0611223344' : o.did ?? '0241000001', destination_name: out ? '' : o.who ?? 'Accueil', destination_user_uuid: out ? null : o.user ?? 'u1' };
};
const LINES = [{ num: '02 41 00 00 01', type: 'Principal', direct: false }, { num: '02 41 00 00 02', type: 'Ligne directe', direct: true }];

test('périodes : heure de Paris, durées égales, même jour de la semaine', () => {
  const now = Date.parse('2026-12-24T14:30:00Z'), at = (r) => [r.from, r.to, r.prevFrom, r.prevTo].map((x) => new Date(x).toISOString());
  assert.deepEqual(at(M.rangeOf('today', now)), ['2026-12-23T23:00:00.000Z', '2026-12-24T14:30:00.000Z', '2026-12-16T23:00:00.000Z', '2026-12-17T14:30:00.000Z']);
  assert.deepEqual(at(M.rangeOf('yesterday', now)), ['2026-12-22T23:00:00.000Z', '2026-12-23T23:00:00.000Z', '2026-12-15T23:00:00.000Z', '2026-12-16T23:00:00.000Z']);
  // Changement d'heure du 25 octobre 2026 dans la période : les bornes restent à minuit, heure de Paris.
  const r = M.rangeOf('7d', Date.parse('2026-10-28T09:00:00Z'));
  assert.deepEqual(at(r), ['2026-10-21T22:00:00.000Z', '2026-10-28T09:00:00.000Z', '2026-10-14T22:00:00.000Z', '2026-10-21T08:00:00.000Z']);
  assert.equal(M.series([], r).items.length, 7);
  for (const p of M.PERIODS) { const x = M.rangeOf(p, now), s = M.series(M.toCalls([cdr(new Date(x.from).toISOString()), cdr(new Date(x.to - 1000).toISOString())]), x); assert.equal(s.items.reduce((a, b) => a + b.ok, 0), 2, `${p} : aucun appel perdu aux bornes`); }
});

test('chiffres : décroché, messagerie, manqué, attente, appels en même temps', () => {
  const l = M.toCalls([cdr('2026-12-21T08:00:00Z', { ring: 10 }), cdr('2026-12-21T08:00:30Z', { ring: 40, talk: 120 }), cdr('2026-12-21T09:00:00Z', { ok: false, ring: 25 }), cdr('2026-12-21T09:30:00Z', { vm: true }), cdr('2026-12-21T10:00:00Z', { out: true, ok: false }), cdr('2026-12-21T10:05:00Z', { out: true, talk: 30 }), cdr('2026-12-21T10:06:00Z', { dir: 'internal' })]);
  assert.deepEqual(M.summary(l), { received: 4, answered: 2, voicemail: 1, missed: 1, rate: 0.5, wait: 25, fast: 0.5, talk: 70, out: 2, outOk: 1, peak: 2 });
  assert.deepEqual(M.summary([]), { received: 0, answered: 0, voicemail: 0, missed: 0, rate: null, wait: null, fast: null, talk: null, out: 0, outOk: 0, peak: 0 }, 'sans appel : pas de taux inventé');
  const h = M.heat(l); assert.deepEqual([h[0][9], h[0][10]], [{ n: 2, no: 0 }, { n: 2, no: 2 }], '8 h UTC est 9 h à Paris, un lundi');
});

test('un appel transféré ne compte qu’une fois', () => {
  const [c, ...rest] = M.toCalls([cdr('2026-12-21T08:00:00Z', { conv: 'x', ring: 10, talk: 20 }), cdr('2026-12-21T08:00:30Z', { conv: 'x', ring: 5, talk: 100, user: 'u2', who: 'Dr Morin' })]);
  assert.equal(rest.length, 0); assert.deepEqual([c.kind, c.wait, c.talk, c.user], ['ok', 10, 120, 'u1']);
  const [d] = M.toCalls([cdr('2026-12-21T08:00:00Z', { conv: 'y', ok: false }), cdr('2026-12-21T08:00:20Z', { conv: 'y', ring: 5 })]);
  assert.deepEqual([d.kind, d.wait], ['ok', 25], 'décroché après un premier essai : l’attente part du début');
});

test('à rappeler : un seul rang par numéro, retiré dès qu’on s’est parlé', () => {
  const l = M.toCalls([
    cdr('2026-12-21T08:00:00Z', { ok: false, num: '0611111111' }), cdr('2026-12-21T09:00:00Z', { vm: true, num: '+33611111111' }),
    cdr('2026-12-21T08:00:00Z', { ok: false, num: '0622222222' }), cdr('2026-12-21T10:00:00Z', { out: true, num: '0622222222' }),
    cdr('2026-12-21T08:00:00Z', { ok: false, num: '0633333333' }), cdr('2026-12-21T10:00:00Z', { out: true, ok: false, num: '0633333333' }),
    cdr('2026-12-21T07:00:00Z', { num: '0644444444' }), cdr('2026-12-21T08:30:00Z', { ok: false, num: '0644444444' }),
    cdr('2026-12-21T08:00:00Z', { ok: false, num: 'anonymous' })]);
  assert.deepEqual(M.toCallBack(l).map((c) => [c.num, c.times, c.voicemail, !!c.tried]), [['0611111111', 2, true, false], ['0644444444', 1, false, false], ['0633333333', 1, false, true]]);
});

test('sans la permission salariés : ni nom, ni ligne directe', () => {
  const all = M.toCalls([cdr('2026-12-21T08:00:00Z', { did: '+33241000002', who: 'Dr Morin' }), cdr('2026-12-21T08:10:00Z')]), x = M.impersonal(all, LINES);
  assert.doesNotMatch(JSON.stringify(x), /Morin|Accueil|u1|24100000?2|00 02/);
  assert.deepEqual(M.byNumber(x.calls, x.lines).map((n) => [n.num, n.label, n.received]), [['0241000001', 'Principal', 1], ['', 'Lignes directes', 1]]);
  assert.deepEqual(M.byNumber(all, LINES).map((n) => [n.num, n.label]), [['0241000001', 'Principal'], ['0241000002', 'Ligne directe']]);
  assert.doesNotMatch(M.toCsv(x.calls, false, x.lines), /Morin|Salarié|0241000002/);
  assert.equal(M.filterCalls(x.calls, { q: 'morin' }).length, 0, 'la recherche ne le révèle pas non plus');
});

test('export : une formule dans le nom de l’appelant est neutralisée', () => {
  const csv = M.toCsv(M.toCalls([cdr('2026-12-21T08:00:00Z', { name: '=HYPERLINK("http://x";"y")' })]), true, LINES);
  assert.ok(csv.startsWith('\uFEFFDate;Heure;'));
  assert.ok(csv.includes(`2026-12-21;09:00;Entrant;Décroché;0611223344;"'=HYPERLINK(""http://x"";""y"")";0241000001;Principal;10;60;Accueil`));
});

test('recherche : numéro écrit de plusieurs façons, nom', () => {
  const l = M.toCalls([cdr('2026-12-21T08:00:00Z', { num: '0611223344', name: 'Mme Petit' }), cdr('2026-12-21T09:00:00Z', { num: '0700000000', ok: false })]);
  for (const q of ['06 11 22', '+33611223344', '0611', 'petit']) assert.equal(M.filterCalls(l, { q }).length, 1, q);
  assert.equal(M.filterCalls(l, { kind: 'no' }).length, 1); assert.equal(M.filterCalls(l, { dir: 'out' }).length, 0);
});

test('permissions : les anciens accès gagnent chiffres et journal, jamais les salariés', () => {
  assert.equal(ALL_PERMS.people, false);
  const old = readPerms({ open: true, exc: true, fwd: true, vm: true, miss: true });
  assert.deepEqual([old.stats, old.log, old.people], [true, true, false]);
  assert.equal(readPerms({ open: true, stats: false }).stats, false);
  for (const v of [null, 'x', [], {}]) assert.ok(Object.values(readPerms(v)).every((b) => b === false));
});

// Un service sur un journal donné, avec le compte des lectures.
function svc(byTenant, over = {}) {
  const asked = [], wazo = { get: async (p, t) => { asked.push([p, t]); if (p.includes('/queues/')) { if (over.noQueues) throw new Error('404'); return { items: [QUEUE, { ...QUEUE, queue_id: 99, queue_name: 'inconnue' }] }; } return serve(byTenant[t] ?? [], p); } };
  const logs = [], published = { nums: [{ num: '02 41 00 00 01', type: 'Principal', d: { t: 'plan' } }, { num: '02 41 00 00 02', type: 'Ligne directe', d: { t: 'user', id: 'u2' } }], users: [{ key: 'u1', who: 'Accueil', ext: '101' }, { key: 'u2', who: 'Dr Morin', ext: '103' }], files: over.files ?? [{ id: 'q1', name: 'Rendez-vous' }] };
  const ops = { read: async () => ({ calls: [{ dir: 'Entrant', ringing: true }, { dir: 'Sortant' }, { dir: 'Interne' }] }) };
  const calls = new PortalCallsService(wazo);
  return { asked, logs, calls, portal: new PortalService({}, { log: async (e) => logs.push(e) }, { get: async () => ({ published }) }, null, ops, calls) };
}
const ctx = (c = 'cA', perms = {}) => ({ client: { id: c, wazoTenantUuid: `t-${c}` }, perms: { ...ALL_PERMS, ...perms }, user: { id: `client:${c}`, name: 'X (espace client)' }, ip: '1.2.3.4' });
const ago = (min, o) => cdr(new Date(Date.now() - min * 60_000).toISOString(), o);

test('service : chaque client ne lit que son journal, une seule fois par minute', async () => {
  const x = svc({ 't-cA': [ago(60), ago(1440 * 30, {})], 't-cB': [ago(60, { num: '0699999999' }), ago(70)] });
  const [a, b] = await Promise.all([x.portal.calls(ctx('cA'), '7d', {}, 0), x.portal.calls(ctx('cB'), '7d', {}, 0)]);
  assert.deepEqual([a.total, b.total], [1, 2]);
  const n = x.asked.length; await x.portal.missed(ctx('cA')); await x.portal.calls(ctx('cA'), '7d', { kind: 'no' }, 0); assert.equal(x.asked.length, n);
  const s = await x.portal.stats(ctx('cA'), '7d');
  assert.equal(s.now.received, 1); assert.deepEqual(s.before && s.before.received, 0);
  assert.equal(s.people, null); assert.doesNotMatch(JSON.stringify([a, s]), /Accueil|Morin/);
  assert.deepEqual(s.queues.map((q) => q.name), ['Rendez-vous'], 'une file inconnue de la configuration n’est pas montrée');
  assert.deepEqual((await x.portal.stats(ctx('cA', { people: true }), '7d')).people.map((p) => [p.name, p.answered]), [['Accueil', 1], ['Dr Morin', 0]]);
  assert.deepEqual(await x.portal.live(ctx('cA')), { total: 2, ringing: 1 });
});

test('service : pas de comparaison quand le journal est plus récent que la période précédente', async () => {
  const s = await svc({ 't-cA': [ago(60), ago(1440 * 9)] }, { noQueues: true }).portal.stats(ctx(), '7d');
  assert.equal(s.before, null); assert.equal(s.queues, null, 'files illisibles : on le dit, on n’affiche pas zéro');
  assert.deepEqual((await svc({}, { files: [] }).portal.stats(ctx(), '7d')).queues, []);
});

test('service : grand journal lu en entier, trop grand refusé, export tracé', async () => {
  const many = Array.from({ length: 2500 }, (_, i) => ago(10 + i * 3)), x = svc({ 't-cA': many });
  assert.equal((await x.portal.calls(ctx(), '7d', {}, 0)).total, 2500);
  assert.equal((await x.portal.calls(ctx(), '7d', {}, 49)).rows.length, 50);
  const csv = await x.portal.exportCalls(ctx(), '7d', {}); assert.equal(csv.trim().split('\r\n').length, 2501);
  assert.deepEqual([x.logs[0].action, x.logs[0].target, x.logs[0].clientId], ['Journal d’appels exporté', '2500 appels, 7 jours', 'cA']);
  const big = svc({}); big.calls.current = async () => { throw new TooMany(); };
  await assert.rejects(big.portal.stats(ctx(), '13w'), (e) => e.getStatus() === 400 && /plus courte/.test(e.message));
});
