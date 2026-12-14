// Renvois : validation des numéros (anti-fraude), motifs des sorties Wazo, et
// ForwardsService contre le faux Wazo. Lancer après `npm run build` : npm test
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkExternal, matchPattern, pickRoute } = require('../dist/ops/forward-rules.js');
const { ForwardsService } = require('../dist/ops/forwards.service.js');
const { createWazo, T } = require('./fake-wazo.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC', partnerId: null };
const PART = { id: 'p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };

// ===== Numéros =====
test('numéros français : formats acceptés et forme lisible', () => {
  for (const n of ['0612345678', '06 12 34 56 78', '06.12.34.56.78', '06-12-34-56-78', '+33612345678', '+33 6 12 34 56 78', '+33 (0)6 12 34 56 78', '0033612345678']) {
    const c = checkExternal(n);
    assert.equal(c.status, 'ok', n); assert.equal(c.display, '06 12 34 56 78', n); assert.equal(c.candidates[0], '0612345678', n);
  }
  assert.equal(checkExternal('0241873012').status, 'ok');
  assert.equal(checkExternal('0800123456').status, 'ok');
  assert.equal(checkExternal('+262262123456').display, '02 62 12 34 56', 'La Réunion en numérotation française');
});

test('numéros mal formés refusés', () => {
  for (const n of ['', '06123', '061234567890', '6123456789', '06 12 34 56 7a', '+33 12', '+', '++33612345678', '06;12', '0012', '+33 0612345678 9', 'abc', '<script>']) {
    assert.equal(checkExternal(n).status, 'refused', JSON.stringify(n));
  }
});

test('surtaxés et numéros spéciaux français', () => {
  assert.equal(checkExternal('0899123456').status, 'refused');
  assert.equal(checkExternal('08 92 12 34 56').status, 'refused');
  assert.equal(checkExternal('+33899123456').status, 'refused');
  assert.equal(checkExternal('0033 8 97 12 34 56').status, 'refused');
  assert.equal(checkExternal('0810123456').status, 'confirm');
  assert.equal(checkExternal('0825123456').status, 'confirm');
  for (const n of ['3949', '3639', '118712', '118 218', '1014', '15', '17', '18', '112', '114', '115', '119', '116000']) assert.equal(checkExternal(n).status, 'refused', n);
  assert.match(checkExternal('112').msg, /urgence/);
  assert.match(checkExternal('3949').msg, /3xxx/);
});

test('international : Europe acceptée, exotique à valider, satellites refusés', () => {
  const uk = checkExternal('+44 20 7946 0958');
  assert.equal(uk.status, 'ok'); assert.deepEqual(uk.candidates, ['00442079460958', '+442079460958', '442079460958']);
  assert.equal(checkExternal('0032 2 123 45 67').status, 'ok');
  assert.equal(checkExternal('+41 22 123 45 67').status, 'ok');
  assert.equal(checkExternal('+1 268 123 4567').status, 'confirm', 'Caraïbes (indicatif +1)');
  assert.equal(checkExternal('+225 07 12 34 56 78').status, 'confirm');
  assert.equal(checkExternal('+44 909 123 4567').status, 'confirm', 'plage majorée britannique');
  assert.equal(checkExternal('+49 900 1234567').status, 'confirm');
  for (const n of ['+881 6 1234 5678', '+870 7 6123 4567', '+882 1234 5678', '+883 1234 5678', '+979 1234 5678']) assert.equal(checkExternal(n).status, 'refused', n);
  assert.equal(checkExternal('+44 1234567890123456').status, 'refused', 'plus de 15 chiffres');
});

test('motifs Asterisk des sorties', () => {
  assert.ok(matchPattern('_0XXXXXXXXX', '0612345678'));
  assert.ok(!matchPattern('_0XXXXXXXXX', '061234567'));
  assert.ok(!matchPattern('_0XXXXXXXXX', '+33612345678'));
  assert.ok(matchPattern('_00.', '00442079460958'));
  assert.ok(!matchPattern('_00.', '00'));
  assert.ok(matchPattern('_+.', '+442079460958'));
  assert.ok(matchPattern('_0[1-79]XXXXXXXX', '0612345678'));
  assert.ok(!matchPattern('_0[1-79]XXXXXXXX', '0812345678'));
  assert.ok(matchPattern('_0ZXXXXXXXX', '0612345678'));
  assert.ok(matchPattern('_0N!', '02'));
  assert.ok(matchPattern('112', '112')); assert.ok(!matchPattern('112', '1120'));
  assert.ok(matchPattern('_0xxxxxxxxx', '0612345678'), 'X en minuscule');
});

test('choix de la sortie : format, trunk et contexte', () => {
  const R = (o) => ({ id: 1, name: 'Sortie France', enabled: true, trunks: 1, patterns: [{ exten: '_0XXXXXXXXX', context: 'to-extern' }, { exten: '_00.', context: 'to-extern' }], ...o });
  const yes = () => true;
  assert.equal(pickRoute(['0612345678'], [], yes).code, 'none');
  assert.match(pickRoute(['0612345678'], [], yes).msg, /aucune sortie opérateur configurée pour ce client/);
  assert.equal(pickRoute(['0612345678'], [R({ trunks: 0 })], yes).code, 'notrunk');
  assert.equal(pickRoute(['0612345678'], [R({ enabled: false })], yes).code, 'notrunk');
  assert.equal(pickRoute(['0612345678'], [R()], () => false).code, 'ctx');
  // Le numéro saisi en +33 est envoyé au format que la sortie reconnaît.
  const fr = pickRoute(checkExternal('+33 6 12 34 56 78').candidates, [R()], yes);
  assert.equal(fr.ok, true); assert.equal(fr.format, '0612345678');
  const plus = pickRoute(checkExternal('06 12 34 56 78').candidates, [R({ patterns: [{ exten: '_+33ZXXXXXXXX', context: 'x' }] })], yes);
  assert.equal(plus.format, '+33612345678');
  const uk = pickRoute(checkExternal('+44 20 7946 0958').candidates, [R({ patterns: [{ exten: '_0XXXXXXXXX', context: 'x' }] })], yes);
  assert.equal(uk.code, 'nomatch');
});

// ===== Service =====
function setup(extra = {}) {
  const w = createWazo(); const log = []; let meta = {};
  let contexts = extra.contexts ?? null; const puts = [];
  const base = w.wazo.call.bind(w.wazo);
  w.wazo.call = async (method, path, opts = {}) => {
    const p = path.split('?')[0];
    if (method === 'GET' && p === '/confd/1.1/contexts') { if (!contexts) throw new Error('404'); return { items: contexts }; }
    if (method === 'GET' && p === '/confd/1.1/outcalls' && extra.outcalls) return { items: extra.outcalls };
    if (method === 'GET' && p === '/confd/1.1/extensions/features' && extra.vm) { const r = await base(method, path, opts); return { items: [...r.items, { feature: 'vmuserslt', exten: '_*97.', enabled: true }] }; }
    let m;
    if (method === 'PUT' && (m = p.match(/^\/confd\/1\.1\/contexts\/(\d+)\/contexts$/))) {
      puts.push(opts.body); const c = contexts.find((x) => x.id === Number(m[1]));
      c.contexts = opts.body.contexts.map((i) => ({ id: i.id, name: contexts.find((x) => x.id === i.id).name })); return;
    }
    return base(method, path, opts);
  };
  if (extra.vm) w.users[0].voicemail = { id: 7, name: 'Accueil' };
  const fws = new ForwardsService({ client: { update: async ({ data }) => { meta = data.meta; } } }, w.wazo, { log: async (e) => log.push(e) },
    { get: async () => ({ id: 'c1', wazoTenantUuid: T, meta }), postes: async () => w.postes() });
  return { fws, w, log, puts, uuid: (i) => w.users[i - 1].uuid };
}

test('le tableau classe chaque personne et décrit les destinations', async () => {
  const { fws, uuid } = setup();
  const b = await fws.board(GC, 'c1');
  const by = (i) => b.people.find((p) => p.uuid === uuid(i));
  assert.equal(by(3).col, 'dnd'); assert.equal(by(4).col, 'fwd'); assert.equal(by(5).col, 'cond'); assert.equal(by(1).col, 'ok');
  assert.equal(by(4).fwd.unconditional.dest.label, '06 12 34 56 78');
  assert.equal(by(4).warn, null, 'la sortie France couvre ce mobile');
  assert.deepEqual(by(5).fwd.busy.dest, { type: 'user', uuid: uuid(1), label: 'Accueil' });
  assert.equal(b.groups[0].name, 'Accueil'); assert.equal(b.out.ok, true);
  assert.ok(b.rules.length >= 3);
});

test('glisser vers Disponible retire Ne pas déranger et tous les renvois, en gardant les destinations', async () => {
  const { fws, w, log, uuid } = setup();
  await fws.setState(GC, 'c1', uuid(3), 'ok', '');
  const b = await fws.setState(GC, 'c1', uuid(4), 'ok', '');
  assert.equal(b.people.find((p) => p.uuid === uuid(3)).col, 'ok');
  assert.equal(b.people.find((p) => p.uuid === uuid(4)).col, 'ok');
  assert.equal(w.fwd()[uuid(4)].unconditional.destination, '0612345678');
  assert.equal(w.dnd()[uuid(3)], false);
  assert.deepEqual(log.map((l) => l.action), ['Présence : disponible', 'Présence : disponible']);
  const d = await fws.setState(GC, 'c1', uuid(2), 'dnd', '');
  assert.equal(d.people.find((p) => p.uuid === uuid(2)).col, 'dnd');
});

test('renvoi immédiat vers un collègue, un groupe, un numéro externe normalisé', async () => {
  const { fws, w, log, uuid } = setup();
  await fws.setOne(GC, 'c1', uuid(2), 'unconditional', { enabled: true, destination: { type: 'user', user: uuid(5) } }, '');
  assert.deepEqual(w.fwd()[uuid(2)].unconditional, { enabled: true, destination: '105' });
  await fws.setOne(GC, 'c1', uuid(2), 'busy', { enabled: true, destination: { type: 'group', group: 1 } }, '');
  assert.equal(w.fwd()[uuid(2)].busy.destination, '600');
  const b = await fws.setOne(GC, 'c1', uuid(1), 'unconditional', { enabled: true, destination: { type: 'ext', number: '+33 6 98 76 54 32' } }, '');
  assert.deepEqual(w.fwd()[uuid(1)].unconditional, { enabled: true, destination: '0698765432' }, 'format national, celui que la sortie reconnaît');
  assert.equal(b.people.find((p) => p.uuid === uuid(1)).col, 'fwd');
  assert.deepEqual(b.recent, [{ n: '06 98 76 54 32' }]);
  assert.equal(log.at(-1).action, 'Renvoi immédiat activé'); assert.match(log.at(-1).target, /Accueil vers 06 98 76 54 32/);
  // Un numéro interne saisi à la main est reconnu comme collègue.
  await fws.setOne(GC, 'c1', uuid(1), 'noanswer', { enabled: true, destination: { type: 'ext', number: '102' } }, '');
  assert.equal(w.fwd()[uuid(1)].noanswer.destination, '102');
});

test('fraude : surtaxé refusé, exotique seulement avec validation explicite, rien n’est écrit', async () => {
  const { fws, w, log, uuid } = setup();
  await assert.rejects(fws.setOne(GC, 'c1', uuid(1), 'unconditional', { enabled: true, destination: { type: 'ext', number: '08 99 12 34 56' } }, ''), /surtaxé/);
  await assert.rejects(fws.setOne(GC, 'c1', uuid(1), 'unconditional', { enabled: true, destination: { type: 'ext', number: '3949' } }, ''), /3xxx/);
  await assert.rejects(fws.setOne(GC, 'c1', uuid(1), 'unconditional', { enabled: true, destination: { type: 'ext', number: '+1 268 123 4567' } }, ''), /valide/);
  assert.equal(w.fwd()[uuid(1)], undefined); assert.equal(log.length, 0);
  await fws.setOne(GC, 'c1', uuid(1), 'unconditional', { enabled: true, confirm: true, destination: { type: 'ext', number: '+1 268 123 4567' } }, '');
  assert.equal(w.fwd()[uuid(1)].unconditional.destination, '0012681234567');
  assert.equal(log.at(-1).after.numeroValideExplicitement, true);
  // Réactiver un renvoi posé depuis le poste vers un surtaxé : refusé aussi.
  w.fwd()[uuid(2)] = { unconditional: { enabled: false, destination: '0899123456' }, busy: { enabled: false }, noanswer: { enabled: false } };
  await assert.rejects(fws.setOne(GC, 'c1', uuid(2), 'unconditional', { enabled: true }, ''), /surtaxé/);
  await assert.rejects(fws.setOne(GC, 'c1', uuid(2), 'unconditional', { enabled: true, destination: { type: 'user', user: uuid(2) } }, ''), /elle-même/);
});

test('les trois renvois et Ne pas déranger en une fois', async () => {
  const { fws, w, log, uuid } = setup();
  const b = await fws.setAll(GC, 'c1', uuid(2), { unconditional: { enabled: false }, busy: { enabled: true, destination: { type: 'user', user: uuid(5) } }, noanswer: { enabled: true, destination: { type: 'ext', number: '02 41 00 00 00' } }, dnd: false }, '');
  assert.deepEqual(w.fwd()[uuid(2)], { unconditional: { enabled: false, destination: null }, busy: { enabled: true, destination: '105' }, noanswer: { enabled: true, destination: '0241000000' } });
  assert.equal(b.people.find((p) => p.uuid === uuid(2)).col, 'cond');
  assert.equal(log.length, 1); assert.equal(log[0].action, 'Renvois modifiés');
});

test('messagerie : code de dépôt de Wazo suivi du poste', async () => {
  const { fws, w, uuid } = setup({ vm: true });
  const b = await fws.setOne(GC, 'c1', uuid(1), 'noanswer', { enabled: true, destination: { type: 'vm' } }, '');
  assert.equal(w.fwd()[uuid(1)].noanswer.destination, '*97101');
  assert.equal(b.people.find((p) => p.uuid === uuid(1)).fwd.noanswer.dest.type, 'vm');
  await assert.rejects(fws.setOne(GC, 'c1', uuid(2), 'noanswer', { enabled: true, destination: { type: 'vm' } }, ''), /pas de messagerie/);
});

test('aucune sortie : le renvoi externe est enregistré mais signalé', async () => {
  const { fws, uuid } = setup({ outcalls: [] });
  const b = await fws.board(GC, 'c1');
  assert.match(b.people.find((p) => p.uuid === uuid(4)).warn, /aucune sortie opérateur configurée pour ce client/);
  assert.equal(b.out.ok, false);
  const pv = await fws.preview(GC, 'c1', uuid(1), { type: 'ext', number: '0612345678' });
  assert.equal(pv.status, 'ok'); assert.match(pv.warn, /ne pourra pas aboutir/);
});

test('sortie hors du contexte des postes : signalée, puis reliée par GC', async () => {
  const contexts = [{ id: 1, name: 'arcades-internal', type: 'internal', contexts: [] }, { id: 2, name: 'to-extern', type: 'outcall', contexts: [] }];
  const outcalls = [{ id: 1, label: 'Sortie France', enabled: true, extensions: [{ extension: { exten: '_0XXXXXXXXX', context: 'to-extern' } }], trunks: [{ id: 1 }] }];
  const { fws, puts, log, uuid } = setup({ contexts, outcalls });
  const b = await fws.board(GC, 'c1');
  assert.match(b.people.find((p) => p.uuid === uuid(4)).warn, /inaccessible aux postes/);
  assert.equal(b.out.canLink, true);
  await assert.rejects(fws.linkOutcalls(PART, 'c1', ''), (e) => e.getStatus() === 403);
  const a = await fws.linkOutcalls(GC, 'c1', '');
  assert.deepEqual(puts, [{ contexts: [{ id: 2 }] }]);
  assert.equal(a.people.find((p) => p.uuid === uuid(4)).warn, null);
  assert.equal(a.out.ok, true); assert.equal(log.at(-1).action, 'Sorties reliées aux postes');
});

test('numéro enregistré dans un format que la sortie ne reconnaît pas', async () => {
  const { fws, w, uuid } = setup();
  w.fwd()[uuid(1)] = { unconditional: { enabled: true, destination: '+33612345678' }, busy: { enabled: false }, noanswer: { enabled: false } };
  const b = await fws.board(GC, 'c1');
  assert.match(b.people.find((p) => p.uuid === uuid(1)).warn, /réenregistre/);
});

test('aperçu : droit d’appel qui bloque l’international', async () => {
  const { fws, uuid } = setup();
  const pv = await fws.preview(GC, 'c1', uuid(1), { type: 'ext', number: '+44 20 7946 0958' });
  assert.equal(pv.status, 'ok'); assert.equal(pv.dial, '00442079460958'); assert.match(pv.warn, /Bloquer l’international/);
  const bad = await fws.preview(GC, 'c1', uuid(1), { type: 'ext', number: '0899 12 34 56' });
  assert.equal(bad.status, 'refused'); assert.equal(bad.dial, null);
});
