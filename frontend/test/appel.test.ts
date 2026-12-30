import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockOf, branches, entryOf, impacts, moment, nextOpen, nowParis, numbersOf, openingAt, routeAsk, verdict, walk, type Config, type Live, type LiveUser } from '../lib/appel.ts';

// Client fictif : 24 décembre 2026 est un jeudi.
const week = [0, 1, 2, 3, 4].map(() => [[9, 12.5], [14, 17.5]]);
const cfg = (): Config => ({
  users: [{ key: 'a', who: 'Accueil', ext: '101' }, { key: 'b', who: 'Dr Bois', ext: '102' }, { key: 'c', who: 'Dr Camus', ext: '103' }], xu: [], hid: [], uo: {},
  grp: [{ id: 'g1', name: 'Standard', ext: '200', strat: 'all', ring: 20, members: ['a', 'b'], over: { t: 'vm', id: 'v9' } }],
  files: [{ id: 'q1', name: 'Attente', ext: '300', strat: 'long', max: 2, agents: ['b'], over: { t: 'user', id: 'c' } }],
  svi: [{ id: 'i1', name: 'Menu', keys: [{ k: '1', d: { t: 'grp', id: 'g1' } }, { k: '2', d: { t: 'user', id: 'c' } }], timeout: { t: 'grp', id: 'g1' }, invalid: null }],
  vm: [{ id: 'v9', name: 'Cabinet', kind: 'grp', owners: ['a'] }, { id: 'v3', name: 'Dr Camus', kind: 'perso', owners: ['c'] }],
  snd: [{ id: 's1', name: 'Fermé' }],
  hor: [{ id: 'h1', name: 'Bureaux', days: [...week, [], []], hol: ['25/12'], exc: [{ d: '24/12', l: 'Réveillon', mode: 'am' }] }],
  plan: { open: { t: 'grp', id: 'g1' }, closed: { t: 'snd', id: 's1' }, hor: 'h1' },
  nums: [{ id: 'n1', num: '02 41 00 00 01', type: 'Principal', d: { t: 'plan' }, sch: { hor: 'h1', closed: { t: 'snd', id: 's1' } } }, { id: 'n2', num: '02 41 00 00 02', type: 'Direct', d: { t: 'user', id: 'c' }, sch: null }],
});
const U = (x: Partial<LiveUser> = {}): LiveUser => ({ st: 'ok', detail: '', dnd: false, unc: null, rna: null, fail: null, ...x });
const live = (users: Record<string, Partial<LiveUser>> = {}, x: Partial<Live> = {}): Live => ({ users: { a: U(users.a), b: U(users.b), c: U(users.c) }, trunk: { s: 'ok', l: 'Trunk enregistré', d: '' }, out: { ok: true, msg: null }, closure: null, ...x });
const TUE = moment('2026-12-22', '10:00'), SAT = moment('2026-12-19', '10:00');
const ls = (w: { steps: { l: string }[] }) => w.steps.map((s) => s.l).join(' | ');

test('horaires : fériés, fermeture dès midi, heure de fin comprise, prochaine ouverture', () => {
  const h = cfg().hor[0];
  assert.equal(TUE.wd, 1);
  assert.equal(openingAt(h, TUE).open, true);
  assert.equal(openingAt(h, moment('2026-12-22', '12:30')).open, true);
  assert.equal(openingAt(h, moment('2026-12-22', '12:31')).open, false);
  assert.equal(openingAt(h, moment('2026-12-24', '10:00')).open, true);
  assert.equal(openingAt(h, moment('2026-12-24', '15:00')).why, 'Réveillon');
  assert.equal(openingAt(h, moment('2026-12-25', '10:00')).why, 'jour férié');
  assert.equal(nextOpen(h, moment('2026-12-24', '15:00')), 'lundi à 9 h');
  assert.equal(nextOpen(h, moment('2026-12-22', '13:00')), 'aujourd’hui à 14 h');
});
test('horaires : une période fermée de Wazo passe avant l’ouverture et porte sa destination', () => {
  const C = cfg(); C.hor[0].wz = [{ open: false, l: 'août', from: '00:00', to: '23:59', wd: [1, 2, 3, 4, 5, 6, 7], md: Array.from({ length: 31 }, (_, i) => i + 1), m: [8], d: { t: 'user', id: 'c' } }];
  const e = entryOf(C, C.nums[0], moment('2027-08-03', '10:00'));
  assert.equal(e.closed, true); assert.deepEqual(e.d, { t: 'user', id: 'c' });
});
test('heure de Paris, quel que soit le fuseau du poste', () => {
  const a = nowParis(new Date('2026-12-24T23:30:00Z')); assert.equal(a.date, '2026-12-25'); assert.equal(a.min, 30);
});
test('simulation : ouvert, fermé, puis personne ne répond', () => {
  const w = walk(cfg(), 'n:n1', TUE); assert.match(ls(w), /ouvert.*Standard : personne ne répond.*Message dans « Cabinet »/);
  assert.deepEqual(w.edges, ['n:n1::d', 'plan::open', 'grp:g1::over']);
  assert.match(ls(walk(cfg(), 'n:n1', SAT)), /fermé \(fermé le samedi\).*Annonce « Fermé »/);
  assert.equal(walk(cfg(), 'n:n1', TUE, { answer: true }).steps.at(-1)!.s, 'ok');
});
test('sans renvoi, la messagerie de la première personne appelée prend l’appel', () => {
  assert.match(ls(walk(cfg(), 'n:n2', TUE)), /Dr Camus ne répond pas \| Message dans « Dr Camus »/);
  // Derrière une file, Wazo n'utilise pas la messagerie personnelle.
  const C = cfg(); C.nums[1].d = { t: 'files', id: 'q1' }; assert.match(ls(walk(C, 'n:n2', TUE)), /Ni renvoi ni messagerie/);
});
test('un transfert vers un numéro interne retombe sur la personne', () => {
  const C = cfg(); C.uo.c = { fwd: { t: 'ext', num: '102' } }; const w = walk(C, 'n:n2', TUE);
  assert.match(ls(w), /Dr Bois ne répond pas \| Message dans « Dr Camus »/);
});
test('boucle détectée', () => {
  const C = cfg(); C.vm = []; C.uo = { b: { fwd: { t: 'user', id: 'c' } }, c: { fwd: { t: 'user', id: 'b' } } };
  assert.equal(walk(C, 'n:n2', TUE).steps.at(-1)!.loop, true);
});
test('diagnostic : hors ligne, le renvoi « sans réponse » ne joue pas', () => {
  const C = cfg(); C.vm = []; C.uo.c = { fwd: { t: 'grp', id: 'g1' } };
  const w = walk(C, 'n:n2', TUE, { live: live({ c: { st: 'off' } }) });
  assert.deepEqual(w.rings, []); assert.match(ls(w), /Dr Camus : téléphone hors ligne/); assert.match(w.steps.at(-1)!.sub![0], /hors ligne/);
  assert.deepEqual(verdict(C, w), { s: 'bad', l: 'Ça ne sonne pas. Dr Camus : téléphone hors ligne' });
  assert.deepEqual(walk(C, 'n:n2', TUE, { live: live({ c: { st: 'off', fail: { t: 'user', id: 'a' } } }) }).rings, ['a']);
});
test('diagnostic : Ne pas déranger passe avant le renvoi immédiat', () => {
  const unc = { l: 'Accueil', dest: { t: 'user', id: 'a' }, warn: null };
  assert.match(ls(walk(cfg(), 'n:n2', TUE, { live: live({ c: { dnd: true, unc } }) })), /Ne pas déranger \| Message dans « Dr Camus »/);
  const w = walk(cfg(), 'n:n2', TUE, { live: live({ c: { unc } }) });
  assert.deepEqual(w.rings, ['a']); assert.match(verdict(cfg(), w).l, /Accueil, mais pas directement/);
});
test('diagnostic : dans un groupe, le renvoi immédiat est ignoré, pas le Ne pas déranger', () => {
  const l = live({ a: { unc: { l: '06', dest: null, warn: null } }, b: { dnd: true } }), w = walk(cfg(), 'n:n1', TUE, { live: l });
  assert.deepEqual(w.rings, ['a']); assert.deepEqual(w.steps.find((s) => s.ring)!.sub, ['Dr Bois : Ne pas déranger']); assert.equal(verdict(cfg(), w).s, 'warn');
  const none = walk(cfg(), 'n:n1', TUE, { live: live({ a: { st: 'off' }, b: { st: 'none' } }) });
  assert.match(verdict(cfg(), none).l, /aucun téléphone ne peut sonner/);
});
test('diagnostic : trunk coupé, fermeture exceptionnelle, fermé', () => {
  const t = walk(cfg(), 'n:n1', TUE, { live: live({}, { trunk: { s: 'bad', l: 'Opérateur : trunk non enregistré', d: '' } }) });
  assert.deepEqual(verdict(cfg(), t), { s: 'bad', l: 'Opérateur : trunk non enregistré' });
  const c = walk(cfg(), 'n:n1', TUE, { live: live({}, { closure: { untilLabel: 'jusqu’à demain', dest: { t: 'vm', id: 'v9' } } }) });
  assert.match(ls(c), /fermeture exceptionnelle, jusqu’à demain.*Cabinet/);
  assert.match(verdict(cfg(), walk(cfg(), 'n:n1', SAT, { live: live() })).l, /^Ça ne sonne pas\. Horaires « Bureaux » : fermé/);
});
test('un numéro direct garde l’horaire réglé dans Wazo tant que sa destination ne change pas', () => {
  const P = cfg(); P.hor.push({ ...P.hor[0], id: 'h2', name: 'Cabinet' }); P.nums[1].sch = { hor: 'h2', closed: { t: 'hang' } };
  assert.equal(walk(P, 'n:n2', SAT).steps.at(-1)!.node, 'hang');
  assert.equal(walk(P, 'n:n2', SAT, { pub: P }).steps.at(-1)!.node, 'hang');
  const D = structuredClone(P); D.nums[1].d = { t: 'user', id: 'a' };
  assert.equal(entryOf(D, D.nums[1], SAT, P).h, null);
  // Le plan n'est pas encore relié à Wazo : aucun horaire ne s'applique.
  const Q = cfg(); Q.nums[0].sch = null; assert.equal(entryOf(Q, Q.nums[0], SAT).closed, false);
});
test('SVI : une suite par touche', () => {
  const C = cfg(); C.nums[1].d = { t: 'svi', id: 'i1' }; const b = branches(C, 'n:n2', TUE);
  assert.deepEqual(b.map((x) => x.keys), ['', '1', '2']); assert.deepEqual(b[2].w.rings, ['c']);
  assert.match(ls(walk(C, 'n:n2', TUE, { keys: '9' })), /touche 9 sans suite, trois fois/);
});
test('numéros d’une personne : ce qui se passe maintenant', () => {
  const C = cfg(), v = (l: Live, a = TUE) => numbersOf(C, 'b', a, l).map((x) => `${x.id} ${x.s} ${x.l}`);
  assert.deepEqual(v(live()), ['n1 ok Sonne']);
  assert.deepEqual(v(live(), SAT), ['n1 warn Fermé (fermé le samedi)']);
  assert.deepEqual(v(live({ b: { dnd: true } })), ['n1 bad Ne sonne pas : Ne pas déranger']);
  assert.equal(numbersOf(C, 'c', TUE, live()).map((x) => x.id).join(), 'n2');
  assert.equal(blockOf(live({ b: { st: 'fail' } }), 'b'), 'téléphone pas encore provisionné');
});
test('avant / après : rien si rien ne change pour l’appelant', () => {
  const P = cfg(), D = structuredClone(P); assert.deepEqual(impacts(P, D, '2026-12-14'), []);
  D.grp[0].name = 'Standard'; D.uo.c = { who: 'Dr Camus', fwd: null }; assert.deepEqual(impacts(P, D, '2026-12-14'), []);
});
test('essai réel : la question dit qui sonne, ce qui sort et la messagerie', () => {
  const C = cfg(); C.nums[1].d = { t: 'svi', id: 'i1' };
  const q = routeAsk(C, 'n2', TUE, live({ b: { dnd: true } }));
  assert.match(q, /vraiment sonner : Accueil, Dr Camus\./); assert.match(q, /« Cabinet »/); assert.doesNotMatch(q, /Dr Bois/);
  C.nums[1].d = { t: 'ext', num: '0612345678' };
  assert.equal(routeAsk(C, 'n2', TUE, live()), 'Aucun téléphone ne devrait sonner en ce moment. L’appel peut aussi partir vers 0612345678, et être facturé.');
});
test('avant / après : ouverture du samedi matin', () => {
  const P = cfg(), D = structuredClone(P); D.hor[0].days[5] = [[9, 12]];
  const r = impacts(P, D, '2026-12-14'); assert.equal(r.length, 1);
  assert.deepEqual(r[0], { nums: ['02 41 00 00 01'], when: 'Sam., de 9 h à 12 h', keys: '', before: ['annonce Fermé'], after: ['Groupe Standard (Accueil, Dr Bois)', 'Messagerie Cabinet'] });
});
test('avant / après : demi-heure, nouveau férié, membre retiré, numéro ajouté', () => {
  const P = cfg();
  const A = structuredClone(P); for (let i = 0; i < 5; i++) A.hor[0].days[i][0][1] = 13; assert.equal(impacts(P, A, '2026-12-14')[0].when, 'Lun. au ven., de 12 h 30 à 13 h');
  const B = structuredClone(P); B.hor[0].exc.push({ d: '02/01', l: 'Pont', mode: 'closed' }, { d: '04/01', l: 'Pont', mode: 'closed' }); assert.equal(impacts(P, B, '2026-12-14')[0].when, 'Le 04/01, de 9 h à 12 h 30 et de 14 h à 17 h 30');
  const E = structuredClone(P); E.grp[0].members = ['a']; assert.deepEqual(impacts(P, E, '2026-12-14')[0].after, ['Groupe Standard (Accueil)', 'Messagerie Cabinet']);
  const F = structuredClone(P); F.nums.push({ id: 'new-n', num: '02 41 00 00 03', type: 'Direct', d: { t: 'user', id: 'a' } }); const f = impacts(P, F, '2026-12-14');
  assert.equal(f.length, 1); assert.equal(f[0].when, 'À toute heure'); assert.deepEqual(f[0].before, ['numéro absent']);
});
test('avant / après : seule la touche modifiée est signalée', () => {
  const P = cfg(); P.nums[1].d = { t: 'svi', id: 'i1' }; const D = structuredClone(P); D.svi[0].keys[1].d = { t: 'user', id: 'b' };
  const r = impacts(P, D, '2026-12-14'); assert.equal(r.length, 1); assert.equal(r[0].keys, 'touche 2');
});
test('avant / après : reste rapide avec beaucoup de numéros', () => {
  const P = cfg(); for (let i = 0; i < 150; i++) P.nums.push({ id: `m${i}`, num: `02 41 01 ${i}`, type: 'Direct', d: { t: i % 2 ? 'plan' : 'svi', id: i % 2 ? undefined : 'i1' } });
  const D = structuredClone(P); D.plan.closed = { t: 'hang' }; const t = Date.now(); const r = impacts(P, D); assert.ok(r.length >= 1); assert.ok(Date.now() - t < 1500);
});
test('avant / après : les touches qui changent pareil tiennent sur une ligne', () => {
  const P = cfg(); P.nums = [{ ...P.nums[1], d: { t: 'svi', id: 'i1' } }]; const D = structuredClone(P); D.grp[0].members = ['a'];
  const r = impacts(P, D, '2026-12-14'); assert.equal(r.length, 1); assert.equal(r[0].keys, 'rien tapé, touche 1');
});
