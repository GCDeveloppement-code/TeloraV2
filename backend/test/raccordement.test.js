// Raccordement opérateur : motifs, anti-fraude, trunks et sorties contre un faux Wazo.
// Lancer après `npm run build` : node --test test/
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../dist/ops/raccordement.rules.js');
const T_ = require('../dist/ops/trunk.rules.js');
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

// ---------- trunks SIP (valeurs fictives : les vraies sont propres à chaque client) ----------
const get = (o, k) => o.find(([a]) => a === k)?.[1];
const SIMPLE = { model: 'unyc', username: 'SIPTEST0001', password: 'Secr3t-Pass', number: '02 00 00 00 01', register: true, codecs: [], host: '', port: 5060, transport: 'udp', cidFormat: 'national' };

test('modèle UNYC : quatre champs suffisent, le reste reprend la configuration Wazo en service', () => {
  const p = T_.normParams(SIMPLE);
  assert.equal(p.label, '0200000001', 'nom du trunk = numéro');
  assert.deepEqual(p.codecs, ['alaw', 'ulaw', 'g722'], 'codecs de base par défaut, A-law en premier');
  assert.equal(T_.checkTrunk(SIMPLE, p, {}, true), null);
  const s = T_.build(p, {}, 'Secr3t-Pass');
  assert.deepEqual(s.endpoint_section_options, [['allow', '!all,alaw,ulaw,g722'], ['contact_user', 'SIPTEST0001'], ['identify_by', 'header,username']]);
  assert.deepEqual(s.aor_section_options, [['contact', 'sip:SIPTEST0001@sippbx.eqinoxe.com']]);
  assert.deepEqual(s.identify_section_options, [['match', 'sippbx.eqinoxe.com'], ['match_header', 'Contact: /<sip:0200000001@.*>/']]);
  // contact_user = s : UNYC met le numéro composé dans le To, lu par l'extension « s » de Wazo.
  assert.deepEqual(s.registration_section_options, [['line', 'yes'], ['outbound_proxy', 'sip:sippbx.eqinoxe.com\\;lr'], ['contact_user', 's'],
    ['server_uri', 'sip:pbx.eqinoxe.com:5060'], ['expiration', '600'], ['client_uri', 'sip:SIPTEST0001@pbx.eqinoxe.com:5060']]);
  assert.deepEqual(s.outbound_auth_section_options, [['username', 'SIPTEST0001'], ['password', 'Secr3t-Pass']]);
  assert.deepEqual(s.registration_outbound_auth_section_options, [['username', 'SIPTEST0001'], ['password', 'Secr3t-Pass']]);
  assert.deepEqual(s.auth_section_options, []);
  // Obligatoires pour UNYC : identifiant, numéro, mot de passe à la création.
  assert.match(T_.checkTrunk({ ...SIMPLE, number: '' }, T_.normParams({ ...SIMPLE, number: '' }), {}, true), /Numéro du trunk/);
  assert.match(T_.checkTrunk({ ...SIMPLE, password: '' }, p, {}, true), /Mot de passe/);
  assert.match(T_.checkTrunk({ ...SIMPLE, username: '' }, T_.normParams({ ...SIMPLE, username: '' }), {}, true), /Identifiant/);
  // Proxy de secours : les appels qui arrivent par lui sont aussi reconnus.
  assert.equal(get(T_.build({ ...p, proxy2: 'sippbx2.eqinoxe.com' }, {}, 'x').identify_section_options, 'match'), 'sippbx.eqinoxe.com,sippbx2.eqinoxe.com');
});

test('lecture inverse : aucun écart sur un trunk du modèle, client_uri différent gardé en réglage avancé', () => {
  const p = T_.normParams({ ...SIMPLE, callerId: '02 00 00 00 02' });
  const ep = { label: p.label, templates: [{ uuid: 'tpl-g' }, { uuid: 'tpl-reg' }], ...T_.build(p, {}, 'Secr3t-Pass') };
  const back = T_.readParams(ep, {}, { model: 'unyc', number: '0200000001', cid: '0200000002' });
  for (const k of ['username', 'number', 'host', 'port', 'domain', 'proxy', 'register', 'codecs']) assert.deepEqual(back[k], p[k], k);
  assert.ok(back.hasPassword); assert.ok(!JSON.stringify(back).includes('Secr3t-Pass'), 'jamais de mot de passe à la lecture');
  const r = T_.readOpts(ep, back);
  assert.ok(T_.SECS.every((s) => r.opts[s].length === 0), JSON.stringify(r.opts));
  // Sans méta (trunk créé hors Telora) : numéro retrouvé dans l'enregistrement.
  assert.equal(T_.readParams(ep, {}, { model: 'unyc' }).number, '0200000001');
  // Cas d'un trunk existant : client_uri avec un autre identifiant que l'authentification.
  const odd = { ...ep, registration_section_options: ep.registration_section_options.map(([k, v]) => [k, k === 'client_uri' ? 'sip:AUTRE0002@pbx.eqinoxe.com:5060' : v]) };
  const b2 = T_.readParams(odd, {}, { model: 'unyc' });
  assert.equal(b2.username, 'SIPTEST0001', 'l’identifiant SIP est celui de l’authentification');
  const o2 = T_.readOpts(odd, b2).opts;
  assert.deepEqual(o2.registration, [{ k: 'client_uri', v: 'sip:AUTRE0002@pbx.eqinoxe.com:5060' }]);
  // Réenregistré tel quel : la valeur particulière est conservée.
  const again = T_.build(b2, { registration: o2.registration.map((x) => [x.k, x.v]) }, 'Secr3t-Pass');
  assert.equal(get(again.registration_section_options, 'client_uri'), 'sip:AUTRE0002@pbx.eqinoxe.com:5060');
  assert.equal(T_.currentPassword(ep), 'Secr3t-Pass');
});

test('avancé : surcharges, retrait, options étrangères gardées', () => {
  assert.deepEqual(T_.applyOpts([['a', '1'], ['b', '2'], ['b', '3']], [['b', '9'], ['c', '4']]), [['a', '1'], ['b', '9'], ['c', '4']]);
  assert.deepEqual(T_.applyOpts([['a', '1'], ['b', '2']], [['a', '']]), [['b', '2']], 'valeur vide = option retirée');
  const p = T_.normParams(SIMPLE);
  const s = T_.build(p, { endpoint: [['dtmf_mode', 'rfc4733'], ['identify_by', '']], registration: [['expiration', '300']] }, 'Secr3t-Pass', { endpoint: [['set_var', 'X=1']] });
  assert.equal(get(s.endpoint_section_options, 'dtmf_mode'), 'rfc4733');
  assert.equal(get(s.endpoint_section_options, 'identify_by'), undefined);
  assert.equal(get(s.registration_section_options, 'expiration'), '300');
  assert.equal(get(s.endpoint_section_options, 'set_var'), 'X=1', 'option posée dans Wazo hors de Telora conservée');
  const r = T_.readOpts(s, T_.readParams(s, {}, { model: 'unyc', number: '0200000001' }));
  assert.deepEqual(r.foreign.endpoint, [['set_var', 'X=1']]);
  assert.deepEqual(r.opts.endpoint.map((x) => x.k).sort(), ['dtmf_mode', 'identify_by']);
  // Authentification demandée à l'opérateur : même mot de passe, jamais relu.
  const a = T_.build(p, { auth: [['username', 'SIPTEST0001']] }, 'Secr3t-Pass');
  assert.equal(get(a.auth_section_options, 'password'), 'Secr3t-Pass');
});

test('avancé : liste blanche par section et valeurs contrôlées (anti-fraude)', () => {
  const p = T_.normParams(SIMPLE);
  const bad = (sec, k, v) => T_.checkTrunk(SIMPLE, p, { [sec]: [[k, v]] }, true);
  assert.match(bad('endpoint', 'context', 'ctx-int'), /n’est pas autorisée/, 'contexte : routage des appels');
  assert.match(bad('endpoint', 'set_var', 'A=1'), /n’est pas autorisée/);
  assert.match(bad('endpoint', 'allow', 'all'), /n’est pas autorisée/, 'codecs : onglet Codecs');
  assert.match(bad('outbound_auth', 'password', 'x'), /n’est pas autorisée/);
  assert.match(bad('outbound_auth', 'username', 'x'), /n’est pas autorisée/);
  assert.match(bad('identify', 'endpoint', 'x'), /n’est pas autorisée/);
  assert.match(bad('endpoint', 'from_user', 'a\nb'), /retour à la ligne/);
  assert.match(bad('endpoint', 'from_user', 'a;b'), /\\;/);
  assert.match(bad('endpoint', 'from_user', 'a\\b'), /barre/);
  assert.match(bad('endpoint', 'from_user', 'x'.repeat(256)), /255/);
  assert.match(bad('registration', 'expiration', 'dix'), /nombre/);
  assert.match(bad('identify', 'match', '1.2.3.4 OR 1=1'), /adresses IP/);
  assert.equal(bad('registration', 'outbound_proxy', 'sip:proxy.exemple.fr\\;lr'), null);
  assert.equal(bad('identify', 'match', '192.0.2.0/24,proxy.exemple.fr'), null);
  assert.equal(bad('identify', 'match_header', 'Contact: /<sip:0200000001@.*>/'), null);
  assert.match(T_.checkTrunk(SIMPLE, { ...p, codecs: ['alaw', 'alaw'] }, {}, true), /doublon/);
  assert.match(T_.checkTrunk(SIMPLE, { ...p, host: 'sip:x.fr' }, {}, true), /Serveur/);
  assert.match(T_.checkTrunk({ ...SIMPLE, password: 'abc;defgh' }, p, {}, true), /;/);
});

test('modèles Orange et Autre : formulaire court, valeurs raisonnables', () => {
  const o = T_.normParams({ model: 'orange', host: 'sbc.exemple.fr', port: 5060, transport: 'udp', register: false, codecs: [], cidFormat: '+E164', number: '0200000003' });
  assert.equal(T_.checkTrunk({ model: 'orange', number: '0200000003' }, o, {}, true), null, 'Orange sans compte : reconnu par l’adresse IP');
  const so = T_.build(o, {}, null);
  assert.deepEqual(so.registration_section_options, []);
  assert.equal(get(so.aor_section_options, 'contact'), 'sip:sbc.exemple.fr:5060');
  assert.equal(get(so.identify_section_options, 'match'), 'sbc.exemple.fr');
  const g = T_.normParams({ model: 'generic', host: 'sip.exemple.fr', port: 5061, transport: 'tls', register: true, username: 'compte1', codecs: ['alaw'], cidFormat: 'national' });
  const sg = T_.build(g, {}, 'Secr3t-Pass');
  assert.equal(get(sg.registration_section_options, 'server_uri'), 'sip:sip.exemple.fr:5061\\;transport=tls');
  assert.equal(get(sg.registration_section_options, 'contact_user'), 'compte1');
  const back = T_.readParams(sg, {}, { model: 'generic' });
  assert.equal(back.transport, 'tls'); assert.equal(back.port, 5061); assert.equal(back.username, 'compte1');
  assert.ok(T_.SECS.every((s) => T_.readOpts(sg, back).opts[s].length === 0));
});

// ---------- service contre un faux Wazo ----------
function setup() {
  const { s, wazo } = fakeWazo(); const log = []; const client = { id: 'c1', wazoTenantUuid: T, wazoContext: 'ctx-int', meta: {}, mainNumber: '02 41 63 55 70' };
  const r = new RaccordementService({ client: { update: async ({ data }) => { client.meta = data.meta; } } }, wazo, { log: async (e) => log.push(e) }, { get: async () => client });
  return { r, s, log, client };
}
const TRUNK = { label: 'UNYC principal', model: 'unyc', username: 'SIPTEST0001', password: 'Secr3t-Pass', number: '02 00 00 00 01', callerId: '02 41 63 55 70', register: true, codecs: ['alaw', 'ulaw', 'g722'], host: '', port: 5060, transport: 'udp', cidFormat: 'national' };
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
  assert.equal(tr.hasPassword, true); assert.equal(tr.host, 'pbx.eqinoxe.com'); assert.equal(tr.model, 'unyc'); assert.equal(tr.context, 'ctx-in');
  assert.equal(s.eps[s.trunks[0].endpoint_sip.uuid].templates[1].uuid, 'tpl-reg');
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

test('trunk UNYC : création simple, mot de passe gardé, réglages avancés et contrôles Wazo', async () => {
  const { r, s, log } = setup();
  const v = await r.createTrunk(GC, 'c1', TRUNK, '');
  const id = v.trunks[0].id; const ep = () => s.eps[s.trunks[0].endpoint_sip.uuid];
  assert.deepEqual(ep().templates, [{ uuid: 'tpl-g' }, { uuid: 'tpl-reg' }], 'modèles parents global + registration_trunk');
  assert.deepEqual(ep().transport, { uuid: 'tr-udp' });
  assert.equal(s.trunks[0].context, 'ctx-in', 'contexte entrant du client');
  assert.equal(ep().label, 'UNYC principal');
  const t = v.trunks[0];
  assert.equal(t.number, '0200000001'); assert.equal(t.hasPassword, true); assert.ok(T_.SECS.every((k) => t.opts[k].length === 0));
  assert.ok(!JSON.stringify(v).includes('Secr3t-Pass') && !JSON.stringify(log).includes('Secr3t-Pass'));
  // Statut d'enregistrement remonté par wazo-calld.
  s.status.set(id, true);
  assert.deepEqual((await r.read(GC, 'c1')).trunks[0].status, { registered: true, calls: 0 });
  // Modification sans mot de passe : gardé ; codecs réordonnés ; réglage avancé.
  const body = { ...TRUNK, password: '', codecs: ['g722', 'alaw'], templates: t.templates, context: t.context, opts: { endpoint: [{ k: 'dtmf_mode', v: 'rfc4733' }] } };
  const v2 = await r.updateTrunk(GC, 'c1', id, body, '');
  assert.equal(T_.currentPassword(ep()), 'Secr3t-Pass');
  assert.equal(ep().endpoint_section_options[0][1], '!all,g722,alaw');
  assert.deepEqual(v2.trunks[0].opts.endpoint, [{ k: 'dtmf_mode', v: 'rfc4733' }]);
  assert.ok(log.some((e) => e.action === 'Trunk modifié' && e.after.avance && !JSON.stringify(e).includes('Secr3t-Pass')), 'réglage avancé tracé, sans mot de passe');
  await r.updateTrunk(GC, 'c1', id, { ...body, password: 'Nouveau-123' }, '');
  assert.equal(T_.currentPassword(ep()), 'Nouveau-123');
  // Contrôles : transport, contexte (jamais l'interne), modèle parent inconnu, option interdite.
  await assert.rejects(r.updateTrunk(GC, 'c1', id, { ...body, transport: 'tcp' }, ''), /transport/i);
  await assert.rejects(r.updateTrunk(GC, 'c1', id, { ...body, context: 'ctx-int' }, ''), /Contexte entrant/);
  await assert.rejects(r.updateTrunk(GC, 'c1', id, { ...body, templates: ['inconnu'] }, ''), /Modèle parent/);
  await assert.rejects(r.updateTrunk(GC, 'c1', id, { ...body, opts: { endpoint: [{ k: 'context', v: 'ctx-int' }] } }, ''), /n’est pas autorisée/);
  // Aperçu du modèle : rien d'écrit, aucun mot de passe.
  const n = s.calls.length;
  const pv = await r.preview(GC, 'c1', TRUNK);
  assert.equal(pv.err, null); assert.equal(pv.gen.registration.find((x) => x.k === 'client_uri').v, 'sip:SIPTEST0001@pbx.eqinoxe.com:5060');
  assert.ok(!JSON.stringify(pv).includes('Secr3t-Pass'));
  assert.ok(s.calls.slice(n).every((c) => c.startsWith('GET')), 'l’aperçu n’écrit rien');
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
