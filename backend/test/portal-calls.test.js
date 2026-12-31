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
  assert.deepEqual(at(M.rangeOf({ period: 'today' }, now)), ['2026-12-23T23:00:00.000Z', '2026-12-24T14:30:00.000Z', '2026-12-16T23:00:00.000Z', '2026-12-17T14:30:00.000Z']);
  assert.deepEqual(at(M.rangeOf({ period: 'yesterday' }, now)), ['2026-12-22T23:00:00.000Z', '2026-12-23T23:00:00.000Z', '2026-12-15T23:00:00.000Z', '2026-12-16T23:00:00.000Z']);
  // Changement d'heure du 25 octobre 2026 dans la période : les bornes restent à minuit, heure de Paris.
  const r = M.rangeOf({ period: '7d' }, Date.parse('2026-10-28T09:00:00Z'));
  assert.deepEqual(at(r), ['2026-10-21T22:00:00.000Z', '2026-10-28T09:00:00.000Z', '2026-10-14T22:00:00.000Z', '2026-10-21T08:00:00.000Z']);
  assert.equal(M.series([], r).items.length, 7);
  for (const p of M.PERIODS) { const x = M.rangeOf({ period: p }, now), s = M.series(M.toCalls([cdr(new Date(x.from).toISOString()), cdr(new Date(x.to - 1000).toISOString())]), x); assert.equal(s.items.reduce((a, b) => a + b.ok, 0), 2, `${p} : aucun appel perdu aux bornes`); }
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
const text = async (it) => { let s = ''; for await (const x of await it) s += x; return s; };
const ago = (min, o) => cdr(new Date(Date.now() - min * 60_000).toISOString(), o);

test('service : chaque client ne lit que son journal, une seule fois par minute', async () => {
  const x = svc({ 't-cA': [ago(60), ago(1440 * 30, {})], 't-cB': [ago(60, { num: '0699999999' }), ago(70)] });
  const [a, b] = await Promise.all([x.portal.calls(ctx('cA'), { period: '7d' }, {}, 0), x.portal.calls(ctx('cB'), { period: '7d' }, {}, 0)]);
  assert.deepEqual([a.total, b.total], [1, 2]);
  const n = x.asked.length; await x.portal.missed(ctx('cA')); await x.portal.calls(ctx('cA'), { period: '7d' }, { kind: 'no' }, 0); assert.equal(x.asked.length, n);
  const s = await x.portal.stats(ctx('cA'), { period: '7d' });
  assert.equal(s.now.received, 1); assert.deepEqual(s.before && s.before.received, 0);
  assert.equal(s.people, null); assert.doesNotMatch(JSON.stringify([a, s]), /Accueil|Morin/);
  assert.deepEqual(s.queues.map((q) => q.name), ['Rendez-vous'], 'une file inconnue de la configuration n’est pas montrée');
  assert.deepEqual((await x.portal.stats(ctx('cA', { people: true }), { period: '7d' })).people.map((p) => [p.name, p.answered]), [['Accueil', 1], ['Dr Morin', 0]]);
  assert.deepEqual(await x.portal.live(ctx('cA')), { total: 2, ringing: 1 });
});

test('service : pas de comparaison quand le journal est plus récent que la période précédente', async () => {
  const s = await svc({ 't-cA': [ago(60), ago(1440 * 9)] }, { noQueues: true }).portal.stats(ctx(), { period: '7d' });
  assert.equal(s.before, null); assert.equal(s.queues, null, 'files illisibles : on le dit, on n’affiche pas zéro');
  assert.deepEqual((await svc({}, { files: [] }).portal.stats(ctx(), { period: '7d' })).queues, []);
});

test('service : grand journal lu en entier, trop grand refusé, export tracé', async () => {
  const many = Array.from({ length: 2500 }, (_, i) => ago(10 + i * 3)), x = svc({ 't-cA': many });
  assert.equal((await x.portal.calls(ctx(), { period: '7d' }, {}, 0)).total, 2500);
  assert.equal((await x.portal.calls(ctx(), { period: '7d' }, {}, 49)).rows.length, 50);
  const csv = await text(x.portal.exportCalls(ctx(), { period: '7d' }, {})); assert.equal(csv.trim().split('\r\n').length, 2501);
  assert.deepEqual([x.logs[0].action, x.logs[0].target, x.logs[0].clientId], ['Journal d’appels exporté', '2500 appels, 7 jours', 'cA']);
  const big = svc({}); big.calls.current = async () => { throw new TooMany(); };
  await assert.rejects(big.portal.stats(ctx(), { period: '13w' }), (e) => e.getStatus() === 400 && /plus courte/.test(e.message));
});

test('jours choisis : bornes à Paris, comparaison en semaines entières, tranche horaire', () => {
  const now = Date.parse('2026-12-24T14:30:00Z'), at = (r) => [r.from, r.to, r.prevFrom, r.prevTo].map((x) => new Date(x).toISOString());
  const r = M.rangeOf({ period: 'custom', from: '2026-12-01', to: '2026-12-10' }, now);
  assert.deepEqual(at(r), ['2026-11-30T23:00:00.000Z', '2026-12-10T23:00:00.000Z', '2026-11-16T23:00:00.000Z', '2026-11-26T23:00:00.000Z']);
  assert.deepEqual([r.days, r.versus], [10, 'à la même période, 2 semaines avant']);
  assert.equal(at(M.rangeOf({ period: 'custom', from: '2026-12-24', to: '2027-01-05' }, now))[1], '2026-12-24T14:30:00.000Z', 'jamais au-delà de maintenant');
  const since = M.rangeOf({ period: 'custom', from: '2020-01-01', to: '2026-12-10' }, now, Date.parse('2026-12-05T10:00:00Z')); assert.equal(since.days, 6, 'on part du premier appel du journal');
  const s = M.series([], M.rangeOf({ period: 'custom', from: '2026-10-01', to: '2026-12-10' }, now)); assert.deepEqual([s.unit, s.items.at(-1).to], ['week', '2026-12-10']);
  for (const [from, to] of [['2026-12-10', '2026-12-01'], ['2027-01-01', '2027-01-02'], [undefined, undefined]]) assert.throws(() => M.rangeOf({ period: 'custom', from, to }, now), M.BadSpan);
  assert.throws(() => M.hoursOf({ period: '7d', h1: '12:00', h2: '12:00' }), M.BadSpan); assert.equal(M.hoursOf({ period: '7d', h1: '00:00', h2: '24:00' }), null);
  const l = M.toCalls(['2026-12-21T07:59:59Z', '2026-12-21T08:00:00Z', '2026-12-21T11:29:59Z', '2026-12-21T11:30:00Z', '2026-07-21T07:00:00Z'].map((x) => cdr(x)));
  assert.equal(M.inHours(l, M.hoursOf({ period: '7d', h1: '09:00', h2: '12:30' })).length, 3, '9 h à Paris, été comme hiver, fin exclue');
  assert.equal(M.spanName({ period: 'custom', from: '2026-12-01', to: '2026-12-10', h1: '09:00', h2: '12:30' }), 'du 01/12/2026 au 10/12/2026, de 09:00 à 12:30');
});

test('export : découpe sans trou ni doublon, changements d’heure compris', () => {
  const from = Date.parse('2026-01-01T00:00:00Z'), to = Date.parse('2026-12-24T14:30:00Z');
  for (const [a, b] of [[from, to], [to - 1000, to], [to - 86400_000, to]]) { const s = M.slices(a, b); assert.equal(s[0][1], b); assert.equal(s.at(-1)[0], a); s.forEach(([x, y], i) => { assert.ok(x < y && y - x <= 32 * 86400_000); if (i) assert.equal(y, s[i - 1][0]); }); }
});

test('service : l’export dépasse la limite de l’écran, suit la tranche horaire, et les files aussi', async () => {
  const DAYS = 200, all = Array.from({ length: 32_000 }, (_, i) => ago(10 + i * ((DAYS * 1440) / 32_000), { num: `06${String(i).padStart(8, '0')}` })), x = svc({ 't-cA': all });
  const day = (n) => new Date(Date.now() - n * 86400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }), span = { period: 'custom', from: '2015-01-01', to: day(0) };
  await assert.rejects(x.portal.calls(ctx(), span, {}, 0), (e) => /plus courte/.test(e.message));
  const rows = (await text(x.portal.exportCalls(ctx(), span, {}))).trim().split('\r\n'); assert.equal(rows.length, 32_001); assert.equal(new Set(rows).size, 32_001);
  const nums = rows.slice(1).map((r) => r.split(';')[4]); assert.deepEqual(nums, [...nums].sort(), 'du plus récent au plus ancien'); assert.match(x.logs[0].target, /^32000 appels, du 01\/01\/2015/);
  const am = (await text(x.portal.exportCalls(ctx(), { ...span, h1: '09:00', h2: '12:30' }, {}))).trim().split('\r\n').slice(1); assert.ok(am.length > 1000 && am.every((r) => r.slice(11, 16) >= '09:00' && r.slice(11, 16) < '12:30'));
  await x.portal.stats(ctx(), { period: '7d', h1: '09:00', h2: '12:30' }); assert.match(x.asked.map((a) => a[0]).find((p) => p.includes('/queues/')), /day_start_time=09:00&day_end_time=12:59$/);
  assert.equal((await text(svc({}).portal.exportCalls(ctx(), span, {}))).trim().split('\r\n').length, 1, 'aucun appel : les titres seuls');
  await assert.rejects(x.portal.exportCalls(ctx(), { period: 'custom', from: '2026-02-02', to: '2026-02-01' }, {}), (e) => e.getStatus() === 400);
});

test('export : un mois trop rempli est coupé en deux, une panne en route est signalée et tracée', async () => {
  const x = svc({}); let n = 0;
  x.calls.read = async (t, a, b) => { n++; if (b - a > 10 * 86400_000) throw new TooMany(); return []; };
  await text(x.portal.exportCalls(ctx(), { period: '30d' }, {})); assert.ok(n > 3);
  const y = svc({}); let k = 0; y.calls.first = async () => 0; y.calls.read = async () => { if (k++) throw new Error('panne'); return M.toCalls([ago(5)]); };
  await assert.rejects(text(y.portal.exportCalls(ctx(), { period: '13w' }, {})), /panne/); assert.match(y.logs[0].target, /^1 appel, 13 semaines \(interrompu\)$/);
});
