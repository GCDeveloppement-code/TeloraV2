// Raccordement opérateur : motifs, anti-fraude, trunks et sorties contre un faux Wazo.
// Lancer après `npm run build` : node --test test/
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../dist/ops/raccordement.rules.js');
const { RaccordementService } = require('../dist/ops/raccordement.service.js');

const GC = { id: 'gc', name: 'Quentin', kind: 'GC', partnerId: null };
const PART = { id: 'p', name: 'Partenaire', kind: 'PARTNER', partnerId: 'p1' };
const { fakeRaccordement: fakeWazo, T } = require('./fake-raccordement.js');

// ---------- règles pures ----------
test('motifs Asterisk : conversion et correspondance', () => {
  assert.ok(R.matches('_0[1-7]XXXXXXXX', '0241635570'));
  assert.ok(R.matches('_0[1-7]XXXXXXXX', '0612345678'));
  assert.ok(!R.matches('_0[1-7]XXXXXXXX', '0899123456'));
  assert.ok(!R.matches('_0[1-7]XXXXXXXX', '061234567'), 'longueur exacte');
  assert.ok(R.matches('_00.', '0012125550100'));
  assert.ok(R.matches('112', '112') && !R.matches('112', '1120'));
  assert.ok(R.matches('_N!', '2') && R.matches('_Z.', '12'));
  assert.ok(!R.validExten('_0[1-7XX'), 'crochet non fermé');
  assert.ok(!R.validExten('_0[]X'), 'crochets vides');
  assert.ok(!R.validExten('0612a'), 'lettre interdite');
  assert.ok(!R.validExten('_+33.'), '+ refusé par Wazo');
});

test('modèles : rien de surtaxé ni hors Europe par défaut', () => {
  for (const p of R.PRESETS.filter((x) => x.def)) for (const e of p.patterns) assert.deepEqual(R.riskOf({ exten: e, strip: 0, ext: '' }), [], `${p.k} ${e}`);
  assert.deepEqual(R.riskOf({ exten: '_08[1-9]XXXXXXX', strip: 0, ext: '' }), ['premium']);
  assert.deepEqual(R.riskOf({ exten: '_3XXX', strip: 0, ext: '' }), ['premium']);
  assert.deepEqual(R.riskOf({ exten: '_00[124-9].', strip: 0, ext: '' }), ['world']);
  assert.deepEqual(R.riskOf({ exten: '_003[0-24-9].', strip: 0, ext: '' }), ['world'], '0033 exclu : pas de surtaxé par la France');
  // Le motif demandé tel quel (0[1-9]) laisse passer le 08 surtaxé : il est classé à risque.
  assert.deepEqual(R.riskOf({ exten: '_0[1-9]XXXXXXXX', strip: 0, ext: '' }), ['premium']);
  assert.deepEqual(R.riskOf({ exten: '_X.', strip: 0, ext: '' }), ['premium', 'world']);
  assert.deepEqual(R.riskOf({ exten: '_00.', strip: 0, ext: '' }), ['premium', 'world'], '_00. permet 0033 899…');
});

test('préfixe de sortie : les chiffres retirés ne masquent pas le risque', () => {
  const fr = R.presetPatterns('fr', '0');
  assert.deepEqual(fr.map((p) => [p.exten, p.strip]), [['_00[1-7]XXXXXXXX', 1], ['_009XXXXXXXX', 1]]);
  assert.equal(R.sent('00612345678', fr[0]), '0612345678');
  assert.deepEqual(R.riskOf({ exten: '_00.', strip: 1, ext: '' }), ['premium', 'world'], '0 + 0899… sort en 0899…, 0 + 001… en 001…');
  assert.deepEqual(R.riskOf({ exten: '_00[1-7]XXXXXXXX', strip: 1, ext: '' }), []);
  assert.deepEqual(R.riskOf({ exten: '_9.', strip: 1, ext: '' }), ['premium', 'world']);
  assert.match(R.checkPattern({ exten: '_X.', strip: 1, ext: '' }), /chiffres fixes/);
  assert.equal(R.checkPattern({ exten: '_90[1-7]XXXXXXXX', strip: 1, ext: '' }), null);
  assert.match(R.checkPattern({ exten: '_0X', strip: 0, ext: '+33' }), /chiffres/);
  // Le préfixe ajouté compte aussi : « 0033 » + 899… arrive en surtaxé chez l'opérateur.
  assert.deepEqual(R.riskOf({ exten: '_0X.', strip: 1, ext: '0033' }), ['premium']);
  assert.deepEqual(R.riskOf({ exten: '_0X.', strip: 1, ext: '00' }), ['premium', 'world']);
});

test('urgences toujours présentes, détection des modèles', () => {
  const urg = R.presetPatterns('urg', '0');
  assert.deepEqual(urg.map((p) => p.exten), R.EMERGENCY, 'jamais de préfixe sur les urgences');
  const list = [...urg, ...R.presetPatterns('fr', '0'), ...R.presetPatterns('free', '0'), { exten: '_0118712', strip: 1, ext: '' }];
  const d = R.detectPresets(list);
  assert.deepEqual(d.presets, ['urg', 'fr', 'free']);
  assert.equal(d.outPrefix, '0');
  assert.deepEqual(d.custom.map((p) => p.exten), ['_0118712']);
});

test('numéro le plus précis gagne, comme Asterisk', () => {
  const list = [{ exten: '_00.' }, { exten: '_0032.' }, { exten: '_0[1-7]XXXXXXXX' }, { exten: '_06XXXXXXXX' }];
  assert.equal(R.bestMatch(list, '0032123456').exten, '_0032.');
  assert.equal(R.bestMatch(list, '0612345678').exten, '_06XXXXXXXX');
  assert.equal(R.bestMatch(list, '0241635570').exten, '_0[1-7]XXXXXXXX');
  assert.equal(R.bestMatch(list, '3949'), null);
  assert.deepEqual(R.classify('0899123456'), ['premium']);
  assert.deepEqual(R.classify('0012125550100'), ['world']);
  assert.deepEqual(R.classify('0612345678'), []);
});

test('options SIP : saisie experte contrôlée, mot de passe jamais relu', () => {
  assert.equal(R.parseOptions('endpoint', 'rtp_timeout = 120\n# commentaire\nset_var = A=1').err, null);
  assert.match(R.parseOptions('endpoint', 'outbound_auth = x').err, /gérée par Telora/);
  assert.match(R.parseOptions('registration', 'auth_password = x').err, /mot de passe/);
  assert.match(R.parseOptions('endpoint', 'from_user = a;b').err, /refusée/);
  assert.match(R.parseOptions('aor', 'pas une option').err, /clé = valeur/);
  const t = { label: 'UNYC', model: 'unyc', host: 'sip.exemple.fr', port: 5060, transport: 'udp', username: '0241635570', password: 'Secr3t-Pass', register: true, codecs: ['alaw', 'g722'], cidFormat: 'national', fromUser: true, expert: { endpoint: 'rtp_timeout = 120' } };
  assert.equal(R.checkTrunk(t, true), null);
  assert.match(R.checkTrunk({ ...t, password: undefined }, true), /obligatoire/);
  assert.equal(R.checkTrunk({ ...t, password: undefined }, false), null, 'modification : mot de passe gardé');
  assert.match(R.checkTrunk({ ...t, host: 'sip:x.fr' }, true), /Serveur/);
  assert.match(R.checkTrunk({ ...t, password: 'abc;defgh' }, true), /;/);
  const sip = R.buildSip(t, 'Secr3t-Pass');
  const get = (o, k) => o.find(([a]) => a === k)?.[1];
  assert.equal(get(sip.endpoint_section_options, 'allow'), '!all,alaw,g722');
  assert.equal(get(sip.endpoint_section_options, 'from_user'), '0241635570');
  assert.equal(get(sip.endpoint_section_options, 'rtp_timeout'), '120');
  assert.equal(get(sip.registration_section_options, 'server_uri'), 'sip:sip.exemple.fr:5060');
  assert.equal(get(sip.registration_section_options, 'line'), 'yes');
  assert.equal(get(sip.registration_outbound_auth_section_options, 'password'), 'Secr3t-Pass');
  const back = R.readSip(sip);
  assert.equal(back.host, 'sip.exemple.fr'); assert.equal(back.username, '0241635570'); assert.ok(back.register && back.hasPassword && back.fromUser);
  assert.equal(back.expert.endpoint, 'rtp_timeout = 120');
  assert.ok(!JSON.stringify(back).includes('Secr3t-Pass'), 'jamais de mot de passe dans la lecture');
  assert.equal(R.currentPassword(sip), 'Secr3t-Pass');
  const tls = R.buildSip({ ...t, transport: 'tls', port: 5061, register: false }, 'Secr3t-Pass');
  assert.equal(get(tls.aor_section_options, 'contact'), 'sip:sip.exemple.fr:5061;transport=tls');
  assert.deepEqual(tls.registration_section_options, []);
});

// ---------- service contre un faux Wazo ----------
function setup() {
  const { s, wazo } = fakeWazo(); const log = []; const client = { id: 'c1', wazoTenantUuid: T, wazoContext: 'ctx-int', meta: {}, mainNumber: '02 41 63 55 70' };
  const r = new RaccordementService({ client: { update: async ({ data }) => { client.meta = data.meta; } } }, wazo, { log: async (e) => log.push(e) }, { get: async () => client });
  return { r, s, log, client };
}
const TRUNK = { label: 'UNYC principal', model: 'unyc', host: 'sip.exemple.fr', port: 5060, transport: 'udp', username: '0241635570', password: 'Secr3t-Pass', register: true, codecs: ['alaw'], cidFormat: 'national', fromUser: false, callerId: '02 41 63 55 70' };
const OUT = { name: 'Sortie principale', enabled: true, presets: ['fr', 'free', 'eu'], outPrefix: '', custom: [], callerId: '0241635570', trunkIds: [] };

test('raccordement réservé aux équipes GC', async () => {
  const { r } = setup();
  await assert.rejects(r.read(PART, 'c1'), (e) => e.getStatus() === 403);
  await assert.rejects(r.createTrunk(PART, 'c1', TRUNK, ''), (e) => e.getStatus() === 403);
});

test('le cas du renvoi qui n’aboutit pas : diagnostic puis mise en service complète', async () => {
  const { r, s, log } = setup();
  let t = await r.test(GC, 'c1', '06 12 34 56 78', '');
  assert.equal(t.ok, false);
  assert.ok(t.fixable);
  assert.ok(t.steps.some((x) => x.s === 'bad' && /contexte sortant/i.test(x.l)));
  assert.ok(t.steps.some((x) => x.s === 'bad' && /Renvoi.*Morin.*sortie/.test(x.l)), 'renvoi en mode outcall signalé');
  // Réparer : contexte sortant créé et relié, renvoi remis en numéro composé dans l'interne.
  await r.repair(GC, 'c1', '');
  const out = s.ctxs.find((c) => c.type === 'outcall');
  assert.deepEqual(s.ctxs[0].contexts, [{ id: out.id }]);
  assert.deepEqual(s.fallbacks.u2.noanswer_destination, { type: 'extension', exten: '0612345678', context: 'ctx-int' });
  // Trunk : créé, mot de passe jamais renvoyé.
  const v = await r.createTrunk(GC, 'c1', TRUNK, '1.2.3.4');
  assert.ok(!JSON.stringify(v).includes('Secr3t-Pass'));
  const tr = v.trunks[0];
  assert.equal(tr.hasPassword, true); assert.equal(tr.host, 'sip.exemple.fr'); assert.equal(tr.model, 'unyc'); assert.equal(tr.context, 'ctx-in');
  assert.equal(s.eps[s.trunks[0].endpoint_sip.uuid].templates[0].uuid, 'tpl-reg');
  assert.ok(log.some((e) => e.action === 'Trunk créé' && !JSON.stringify(e).includes('Secr3t-Pass')), 'journal sans mot de passe');
  // Sortie avec ce trunk : urgences ajoutées d'office.
  const v2 = await r.saveOutcall(GC, 'c1', null, { ...OUT, trunkIds: [tr.id] }, '');
  const o = v2.outcalls[0];
  assert.ok(o.emergency); assert.deepEqual(o.presets, ['urg', 'fr', 'free', 'eu']); assert.equal(o.callerId, '02 41 63 55 70');
  s.status.set(tr.id, true);
  t = await r.test(GC, 'c1', '0612345678', '');
  assert.equal(t.ok, true, JSON.stringify(t.steps.filter((x) => x.s === 'bad')));
  assert.equal(t.path.trunk, 'UNYC principal'); assert.equal(t.path.registered, true);
  assert.ok(t.steps.some((x) => x.s === 'ok' && /Renvoi immédiat de Accueil/.test(x.l)));
  // Trunk non enregistré : clairement signalé.
  s.status.set(tr.id, false);
  t = await r.test(GC, 'c1', '0612345678', '');
  assert.ok(t.steps.some((x) => x.s === 'bad' && /pas enregistré/.test(x.l)));
});

test('mot de passe : gardé s’il n’est pas changé, remplacé sinon', async () => {
  const { r, s } = setup();
  const v = await r.createTrunk(GC, 'c1', TRUNK, '');
  const id = v.trunks[0].id; const ep = () => s.eps[s.trunks[0].endpoint_sip.uuid];
  await r.updateTrunk(GC, 'c1', id, { ...TRUNK, password: '', codecs: ['alaw', 'g722'] }, '');
  assert.equal(R.currentPassword(ep()), 'Secr3t-Pass');
  assert.equal(R.readSip(ep()).codecs.join(), 'alaw,g722');
  await r.updateTrunk(GC, 'c1', id, { ...TRUNK, password: 'Nouveau-123' }, '');
  assert.equal(R.currentPassword(ep()), 'Nouveau-123');
  await assert.rejects(r.updateTrunk(GC, 'c1', id, { ...TRUNK, transport: 'tcp' }, ''), /transport/i);
});

test('anti-fraude : surtaxés et hors Europe bloqués sans autorisation tracée', async () => {
  const { r, s, log } = setup();
  await assert.rejects(r.saveOutcall(GC, 'c1', null, { ...OUT, presets: ['fr', 'prem'] }, ''), /bloqué/);
  await assert.rejects(r.saveOutcall(GC, 'c1', null, { ...OUT, custom: [{ exten: '_0[1-9]XXXXXXXX', strip: 0, ext: '' }] }, ''), /surtaxés/);
  await assert.rejects(r.saveOutcall(GC, 'c1', null, { ...OUT, custom: [{ exten: '_X.', strip: 1, ext: '' }] }, ''), /chiffres fixes/);
  await assert.rejects(r.setAllow(GC, 'c1', 'world', true, 'court', ''), /raison/);
  await r.setAllow(GC, 'c1', 'world', true, 'Client exportateur, demande écrite du 12/12', '');
  assert.ok(log.some((e) => /Autorisation activée/.test(e.action) && e.after.raison));
  const v = await r.saveOutcall(GC, 'c1', null, { ...OUT, presets: ['fr', 'world'] }, '');
  assert.ok(v.outcalls[0].presets.includes('world'));
  // Retirer l'autorisation retire les motifs qui en dépendaient.
  const after = await r.setAllow(GC, 'c1', 'world', false, undefined, '');
  assert.ok(!after.outcalls[0].presets.includes('world'));
  assert.ok(s.outcalls[0].extensions.every((e) => !e.exten.startsWith('_00[1')));
  assert.equal(after.allow.world, null);
});

test('sorties : urgences jamais perdues, motifs uniques, trunk utilisé protégé', async () => {
  const { r, s } = setup();
  const v = await r.createTrunk(GC, 'c1', TRUNK, '');
  const tid = v.trunks[0].id;
  const a = (await r.saveOutcall(GC, 'c1', null, { ...OUT, trunkIds: [tid] }, '')).saved;
  await assert.rejects(r.saveOutcall(GC, 'c1', null, { ...OUT, name: 'Doublon', presets: ['fr'] }, ''), /déjà dans la sortie/);
  const b = (await r.saveOutcall(GC, 'c1', null, { ...OUT, name: 'Mobiles', presets: [], custom: [{ exten: '_06XXXXXXXX', strip: 0, ext: '' }], trunkIds: [tid] }, '')).saved;
  assert.ok(!s.outcalls.find((o) => o.id === b).extensions.some((e) => e.exten === '112'), 'urgences dans une seule sortie');
  // Retirer « fr » d'une sortie qui porte les urgences : elles restent.
  await r.saveOutcall(GC, 'c1', a, { ...OUT, presets: ['free'], trunkIds: [tid] }, '');
  assert.ok(s.outcalls.find((o) => o.id === a).extensions.some((e) => e.exten === '112'));
  await assert.rejects(r.deleteTrunk(GC, 'c1', tid, ''), /sert encore/);
  // Supprimer la sortie des urgences : elles passent à l'autre.
  await r.deleteOutcall(GC, 'c1', a, '');
  assert.ok(s.outcalls.find((o) => o.id === b).extensions.some((e) => e.exten === '112'));
  assert.ok(!s.exts.some((e) => e.exten === '_080XXXXXXX'), 'extensions de la sortie supprimée retirées du contexte');
  // Ordre des trunks (glisser-déposer).
  const v2 = await r.createTrunk(GC, 'c1', { ...TRUNK, label: 'Secours' }, '');
  const t2 = v2.trunks.find((t) => t.label === 'Secours').id;
  const o = await r.reorder(GC, 'c1', b, [t2, tid], '');
  assert.deepEqual(o.outcalls.find((x) => x.id === b).trunks, [t2, tid]);
  await assert.rejects(r.reorder(GC, 'c1', b, [999], ''), /introuvable/);
});
