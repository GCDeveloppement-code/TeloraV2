// Faux Wazo pour tester le vrai OpsService sans serveur Wazo (tests et CI).
// Les réponses suivent les schémas de wazo-confd, calld et call-logd.
// createWazo() repart d'un état neuf à chaque appel.
const T = 'tenant-arcades';
function createWazo() {
const users = [
  ['u1', 1, 'Accueil', '', '101', 'u1-uuid'], ['u2', 2, 'Dr', 'Lefèvre', '102'], ['u3', 3, 'Dr', 'Morin', '103'], ['u4', 4, 'Dr', 'Caillaud', '104'], ['u5', 5, 'Secrétariat', '', '105'],
].map(([k, id, f, l, ext]) => ({ id, uuid: `0000000${id}-aaaa-4aaa-8aaa-00000000000${id}`, firstname: f, lastname: l, ext, call_record_incoming_external_enabled: id <= 2, call_record_outgoing_external_enabled: false,
  groups: id === 1 || id === 5 ? [{ id: 1, uuid: 'grp-1', name: 'grp1', label: 'Accueil' }] : [] }));
const U = (i) => users[i - 1];
const lines = users.map((u, i) => ({ id: 10 + i, context: 'arcades-internal', device_id: i < 4 ? 'd'.repeat(31) + i : null, endpoint_sip: { uuid: `e${i}`, name: `sip${i}`, label: '' },
  extensions: [{ exten: u.ext }], users: [{ uuid: u.uuid, firstname: u.firstname, lastname: u.lastname }] }));
lines.push({ id: 20, context: 'arcades-internal', device_id: null, endpoint_sip: { uuid: 'e9', name: 'sip9' }, extensions: [{ exten: '110' }], users: [] });
const devices = [0, 1, 2, 3].map((i) => ({ id: 'd'.repeat(31) + i, mac: `80:5e:c0:aa:00:0${i}`, ip: `10.0.0.${10 + i}`, vendor: 'Yealink', model: 'T54W', status: i === 3 ? 'not_configured' : 'configured' }))
  .concat([{ id: 'f'.repeat(32), mac: '80:5e:c0:bb:11:22', ip: '10.0.0.40', vendor: 'Yealink', model: 'T46U', status: 'not_configured' }]);
const unalloc = [{ id: 'c'.repeat(32), mac: '00:15:65:aa:bb:cc', ip: '192.168.1.80', vendor: 'Yealink', model: 'T31P', status: 'not_configured' }];
let dnd = { [U(3).uuid]: true };
const fwd = { [U(4).uuid]: { unconditional: { enabled: true, destination: '0612345678' }, busy: { enabled: false }, noanswer: { enabled: false } }, [U(5).uuid]: { unconditional: { enabled: false }, busy: { enabled: true, destination: '101' }, noanswer: { enabled: false } } };
let keys = { [U(1).uuid]: { 1: { blf: true, label: '', destination: { type: 'user', user_id: 1, user: { firstname: 'Accueil', lastname: '' } } }, 2: { blf: true, label: 'Dr Lefèvre', destination: { type: 'user', user_id: 2 } }, 5: { blf: false, label: 'Renvoi', destination: { type: 'forward', forward: 'unconditional' } } } };
let perms = [{ id: 1, name: 'Bloquer l’international', mode: 'deny', extensions: ['_00.', '_+.'], enabled: true, users: [], groups: [], outcalls: [{ id: 1 }] },
  { id: 2, name: 'Bloquer les surtaxés', mode: 'deny', extensions: ['_089.', '_081.', '_082.'], enabled: true, users: [], groups: [], outcalls: [{ id: 1 }] },
  { id: 3, name: 'International pour la direction', mode: 'allow', extensions: ['_00.'], enabled: false, users: [{}, {}], groups: [], outcalls: [] }];
// Fonctions de service modifiables (écrans Interception, Conférences...).
const coll = {
  incalls: [{ id: 1, extensions: [{ exten: '0241873012' }], destination: { type: 'user', user_id: 1 } }, { id: 2, extensions: [{ exten: '0241873099' }], destination: { type: 'application', application: 'fax_to_mail', email: 'fax@arcades.fr' } }],
  switchboards: [{ uuid: 'sb-1', name: 'Standard Accueil', extensions: [{ exten: '700' }], members: { users: [{ uuid: U(1).uuid, firstname: 'Accueil', lastname: '' }] } }],
  callpickups: [{ id: 1, name: 'Interception Arcades', interceptors: { users: [U(1), U(5)], groups: [] }, targets: { users: [U(2), U(3), U(4)], groups: [{ id: 1, name: 'grp1', label: 'Accueil' }] } }],
  conferences: [{ id: 1, name: 'Réunion du lundi', pin: '4242', max_users: 10, extensions: [{ exten: '800' }] }, { id: 2, name: 'Salle des médecins', pin: null, extensions: [{ exten: '801' }] }],
  parkinglots: [{ id: 1, name: 'Parking', slots_start: '701', slots_end: '706', timeout: 45, extensions: [{ exten: '700' }] }],
  pagings: [{ id: 1, name: 'Tout le cabinet', number: '11', duplex: false, enabled: true, callers: { users: [U(1)] }, members: { users: [U(2), U(3), U(4), U(5)] } }],
  callfilters: [{ id: 1, name: 'Dr Morin', strategy: 'all_surrogates_then_all_recipients', surrogates_timeout: 15, enabled: true, recipients: { users: [{ uuid: U(3).uuid, firstname: 'Dr', lastname: 'Morin', timeout: 20 }] }, surrogates: { users: [{ uuid: U(5).uuid, firstname: 'Secrétariat', lastname: '', member_id: 1, exten: '*37001' }] } }],
};
let nextId = 900; const exts = [];
let announce = { recording_start: null, recording_stop: null };
const now = Date.now();
const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
const cdr = [
  { id: 501, start: iso(4), duration: 184, answered: true, call_direction: 'inbound', source_extension: '0241556677', source_name: '', destination_extension: '101', destination_name: 'Accueil', recordings: [{ uuid: '9a9a9a9a-1111-4111-8111-111111111111' }] },
  { id: 502, start: iso(22), duration: 0, answered: false, call_direction: 'inbound', source_extension: '0611223344', destination_extension: '102', destination_name: 'Dr Lefèvre', recordings: [] },
  { id: 503, start: iso(48), duration: 612, answered: true, call_direction: 'outbound', source_extension: '103', source_name: 'Dr Morin', requested_extension: '0033123456789', destination_extension: '0033123456789', recordings: [] },
  { id: 504, start: iso(75), duration: 95, answered: true, call_direction: 'inbound', source_extension: '0240112233', destination_extension: '101', destination_name: 'Accueil', recordings: [{ uuid: '9b9b9b9b-2222-4222-8222-222222222222' }] },
  { id: 505, start: iso(130), duration: 40, answered: true, call_direction: 'internal', source_extension: '102', source_name: 'Dr Lefèvre', destination_extension: '105', destination_name: 'Secrétariat', recordings: [] },
  { id: 506, start: iso(200), duration: 4200, answered: true, call_direction: 'outbound', source_extension: '104', source_name: 'Dr Caillaud', requested_extension: '0899123456', destination_extension: '0899123456', recordings: [] },
];
const routes = {
  '/confd/1.1/users': () => ({ items: users }),
  '/confd/1.1/lines': () => ({ items: lines }),
  '/confd/1.1/devices': () => ({ items: devices }),
  '/confd/1.1/devices/unallocated': () => ({ items: unalloc }),
  '/confd/1.1/groups': () => ({ items: [{ id: 1, uuid: 'grp-1', label: 'Accueil', name: 'grp1', extensions: [{ exten: '600' }] }] }),
  '/confd/1.1/callfilters': () => ({ items: coll.callfilters }),
  '/confd/1.1/switchboards': () => ({ items: coll.switchboards }),
  '/calld/1.0/switchboards/sb-1/calls/queued': () => ({ items: [{}, {}] }),
  '/calld/1.0/switchboards/sb-1/calls/held': () => ({ items: [{}] }),
  '/confd/1.1/callpickups': () => ({ items: coll.callpickups }),
  '/confd/1.1/extensions/features': () => ({ items: [['pickup', '*8'], ['enablednd', '*25'], ['fwdunc', '_*21.'], ['fwdbusy', '_*23.'], ['fwdrna', '_*22.'], ['vmusermsg', '*98'], ['paging', '_*11.'], ['callrecord', '*26'], ['incallfilter', '*27'], ['blindxfer', '*1']].map(([feature, exten]) => ({ feature, exten, enabled: true })) }),
  '/confd/1.1/conferences': () => ({ items: coll.conferences }),
  '/calld/1.0/conferences/1/participants': () => ({ items: [{ caller_id_name: 'Dr Lefèvre', caller_id_number: '102' }, { caller_id_name: 'Dr Morin', caller_id_number: '103' }] }),
  '/calld/1.0/conferences/2/participants': () => ({ items: [] }),
  '/confd/1.1/parkinglots': () => ({ items: coll.parkinglots }),
  '/calld/1.0/parkings/1': () => ({ calls: [{ slot: '702', caller_id_name: 'M. Durand', caller_id_num: '0612345678', parker_caller_id_name: 'Accueil', parked_at: iso(2) }] }),
  '/confd/1.1/pagings': () => ({ items: coll.pagings }),
  '/dird/0.1/phonebooks': () => ({ items: [{ uuid: 'pb1', name: 'Laboratoires et confrères' }] }),
  '/dird/0.1/phonebooks/pb1/contacts': () => ({ items: [{}], total: 48 }),
  '/confd/1.1/incalls': () => ({ items: coll.incalls }),
  '/calld/1.0/calls': () => ({ items: [{ call_id: 'c1', caller_id_name: '', caller_id_number: '0241556677', peer_caller_id_name: 'Accueil', status: 'Up', direction: 'inbound', creation_time: iso(3), talking_to: { c2: 'x' } }, { call_id: 'c2', caller_id_name: 'Accueil', status: 'Up', talking_to: { c1: 'x' } }, { call_id: 'c3', caller_id_number: '0611000000', peer_caller_id_name: 'Dr Morin', status: 'Ringing', direction: 'inbound', creation_time: iso(0.2) }] }),
  '/call-logd/1.0/cdr': () => ({ items: cdr }),
  '/confd/1.1/recordings/announcements': () => announce,
  '/confd/1.1/sounds': () => ({ items: [{ name: 'telora', files: [{ name: 'information-enregistrement.wav', formats: [{ path: '/var/lib/wazo/sounds/tenants/x/telora/information-enregistrement.wav' }] }, { name: 'bienvenue.wav', formats: [{ path: '/var/lib/wazo/sounds/tenants/x/telora/bienvenue.wav' }] }] }] }),
  '/confd/1.1/callpermissions': () => ({ items: perms }),
  '/confd/1.1/users/blocklist/numbers': () => ({ items: [{ number: '+33899000000', label: 'Démarchage', user_firstname: 'Dr', user_lastname: 'Morin' }, { number: '+33899000000', label: 'Démarchage', user_firstname: 'Accueil', user_lastname: '' }, { number: '+33612000000', label: null, user_firstname: 'Dr', user_lastname: 'Lefèvre' }] }),
  '/confd/1.1/outcalls': () => ({ items: [{ id: 1, label: 'Sortie France', enabled: true, extensions: [{ extension: { exten: '_0XXXXXXXXX' }, caller_id: '0241873012' }, { extension: { exten: '_00.' }, caller_id: '' }], trunks: [{ id: 1, endpoint_sip: { name: 'unyc-principal', label: 'UNYC principal' } }, { id: 2, endpoint_sip: { name: 'unyc-secours', label: 'UNYC secours' } }] }] }),
  '/confd/1.1/trunks': () => ({ items: [{ id: 1, context: 'from-extern', endpoint_sip: { name: 'unyc-principal', label: 'UNYC principal' }, outcalls: [{}] }, { id: 2, context: 'from-extern', endpoint_sip: { name: 'unyc-secours', label: 'UNYC secours' }, outcalls: [{}] }] }),
};
class FakeWazo {
  constructor() { this.calls = []; }
  async call(method, path, opts = {}) {
    this.calls.push(`${method} ${path}`);
    const p = path.split('?')[0];
    let m;
    if (method === 'GET') {
      if (routes[p]) return routes[p]();
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)\/services$/))) return { dnd: { enabled: !!dnd[m[1]] }, incallfilter: { enabled: false } };
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)\/forwards$/))) return fwd[m[1]] ?? { unconditional: { enabled: false }, busy: { enabled: false }, noanswer: { enabled: false } };
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)\/funckeys$/))) return { keys: keys[m[1]] ?? {} };
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)$/))) return users.find((u) => u.uuid === m[1]);
      if ((m = p.match(/^\/confd\/1\.1\/lines\/(\d+)$/))) { const l = lines.find((x) => x.id === Number(m[1])); if (!l) throw Object.assign(new Error('404'), { status: 404 }); return l; }
      if ((m = p.match(/^\/confd\/1\.1\/endpoints\/sip\/(\w+)$/))) return { endpoint_section_options: m[1] === 'e0' ? [['allow', '!all,g722,alaw']] : [] };
      if ((m = p.match(/^\/confd\/1\.1\/callpermissions\/(\d+)$/))) return perms.find((x) => x.id === Number(m[1]));
      if ((m = p.match(/^\/call-logd\/1\.0\/cdr\/(\d+)$/))) return cdr.find((x) => x.id === Number(m[1]));
    }
    if (method === 'PUT') {
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)\/services\/dnd$/))) { dnd[m[1]] = opts.body.enabled; return; }
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)\/forwards$/))) { fwd[m[1]] = JSON.parse(JSON.stringify(opts.body)); return; }
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)\/forwards\/(unconditional|busy|noanswer)$/))) { (fwd[m[1]] ??= { unconditional: { enabled: false }, busy: { enabled: false }, noanswer: { enabled: false } })[m[2]] = { ...opts.body }; return; }
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)\/funckeys\/(\d+)$/))) { (keys[m[1]] ??= {})[m[2]] = { ...opts.body, destination: { ...opts.body.destination } }; return; }
      if ((m = p.match(/^\/confd\/1\.1\/callpermissions\/(\d+)$/))) { perms = perms.map((x) => (x.id === Number(m[1]) ? { ...x, ...opts.body } : x)); return; }
      if (p === '/confd/1.1/recordings/announcements') { announce = { ...announce, ...opts.body }; return; }
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)$/))) { Object.assign(users.find((u) => u.uuid === m[1]), opts.body); return; }
      if ((m = p.match(/^\/confd\/1\.1\/devices\/unallocated\/(\w+)$/))) { const i = unalloc.findIndex((d) => d.id === m[1]); devices.push(unalloc.splice(i, 1)[0]); return; }
      if ((m = p.match(/^\/confd\/1\.1\/lines\/(\d+)\/devices\/(\w+)$/))) { lines.find((x) => x.id === Number(m[1])).device_id = m[2]; return; }
      if ((m = p.match(/^\/confd\/1\.1\/lines\/(\d+)$/))) { Object.assign(lines.find((x) => x.id === Number(m[1])), opts.body); return; }
    }
    if (method === 'DELETE') {
      if ((m = p.match(/^\/confd\/1\.1\/users\/([\w-]+)\/funckeys\/(\d+)$/))) { delete keys[m[1]][m[2]]; return; }
    }

    // Écriture générique des fonctions de service, des numéros internes et des droits d'appel.
    const C = (n) => coll[n];
    const byId = (n, id) => C(n).find((x) => String(x.id) === id || x.uuid === id);
    const who = (l) => (l ?? []).map((x) => users.find((u) => u.uuid === x.uuid) ?? x);
    if ((m = p.match(/^\/confd\/1\.1\/(switchboards|callpickups|conferences|parkinglots|pagings|callfilters|incalls)(?:\/([\w-]+))?(?:\/(extensions|interceptors|targets|callers|members|recipients|surrogates)(?:\/(\w+))?)?$/))) {
      const [, n, id, sub, x] = m;
      if (method === 'GET' && id && !sub) return byId(n, id);
      if (method === 'POST' && !id) { const o = { id: nextId++, ...opts.body }; if (n === 'switchboards') o.uuid = `sb-${o.id}`; C(n).push(o); return o; }
      const o = id && byId(n, id);
      if (o && method === 'PUT' && !sub) { Object.assign(o, opts.body); return; }
      if (o && method === 'DELETE' && !sub) { coll[n] = C(n).filter((y) => y !== o); return; }
      if (o && sub === 'extensions') { if (method === 'PUT') o.extensions = [exts.find((e) => String(e.id) === x)]; else o.extensions = []; return; }
      if (o && method === 'PUT' && sub) { o[sub] = { ...(o[sub] ?? {}), [x]: x === 'users' ? who(opts.body.users) : opts.body.groups }; if (n === 'switchboards') o.members = { users: who(opts.body.users) }; return; }
    }
    if (method === 'GET' && p === '/confd/1.1/contexts' && path.includes('type=incall')) return { items: [{ name: 'from-extern' }] };
    if (method === 'GET' && p === '/confd/1.1/contexts') return { items: [{ id: 1, name: 'arcades-internal', user_ranges: [{ start: '100', end: '199' }], conference_room_ranges: [{ start: '800', end: '899' }] }] };
    if (method === 'PUT' && p === '/confd/1.1/contexts/1') return;
    if (method === 'GET' && p === '/confd/1.1/extensions') { const q = new URLSearchParams(path.split('?')[1] ?? ''); return { items: exts.filter((e) => e.exten === q.get('exten')) }; }
    if (method === 'POST' && p === '/confd/1.1/extensions') { const e = { id: nextId++, ...opts.body }; exts.push(e); return e; }
    if (method === 'PUT' && (m = p.match(/^\/confd\/1\.1\/extensions\/(\d+)$/))) { Object.assign(exts.find((e) => String(e.id) === m[1]) ?? {}, opts.body); return; }
    if (method === 'DELETE' && p.startsWith('/confd/1.1/extensions/')) return;
    if (method === 'GET' && p === '/confd/1.1/moh') return { items: [{ name: 'default', label: 'Musique par défaut' }] };
    if (method === 'POST' && p === '/confd/1.1/callpermissions') { const o = { id: nextId++, users: [], groups: [], outcalls: [], ...opts.body }; perms.push(o); return o; }
    if (method === 'DELETE' && (m = p.match(/^\/confd\/1\.1\/callpermissions\/(\d+)$/))) { perms = perms.filter((x) => x.id !== Number(m[1])); return; }
    if ((m = p.match(/^\/confd\/1\.1\/(users|groups|outcalls)\/([\w-]+)\/callpermissions\/(\d+)$/))) {
      const o = perms.find((x) => x.id === Number(m[3])); const k = m[1];
      if (o) { o[k] = (o[k] ?? []).filter((y) => String(y.uuid ?? y.id) !== m[2]); if (method === 'PUT') o[k].push(k === 'users' ? { uuid: m[2] } : k === 'groups' ? { id: 1, uuid: m[2] } : { id: Number(m[2]) }); }
      return;
    }
    throw new Error(`Faux Wazo : ${method} ${path} non prévu`);
  }
  get(p, t) { return this.call('GET', p, { tenant: t }); }
  put(p, b, t) { return this.call('PUT', p, { tenant: t, body: b }); }
  post(p, b, t) { return this.call('POST', p, { tenant: t, body: b }); }
  del(p, t) { return this.call('DELETE', p, { tenant: t }); }
  async download() { return { type: 'audio/wav', body: Buffer.from('RIFF....WAVEfmt ') }; }
  async endpointStates() { return new Map([['sip0', 'Not in use'], ['sip1', 'In use'], ['sip2', 'Unavailable'], ['sip3', 'Not in use']]); }
}
function postes() {
  const st = { sip0: 'ok', sip1: 'ok', sip2: 'off', sip3: 'fail' };
  return lines.map((l) => { const d = devices.find((x) => x.id === l.device_id); const u = l.users[0];
    return { lineId: l.id, deviceId: d?.id ?? null, ext: l.extensions[0].exten, who: u ? `${u.firstname} ${u.lastname}`.trim() : 'Ligne libre', userUuid: u?.uuid ?? null, model: d ? `${d.vendor} ${d.model}` : '', mac: d?.mac ?? '', ip: d?.ip ?? null, st: d ? st[l.endpoint_sip.name] ?? 'fail' : 'none', detail: '' }; });
}
  return { wazo: new FakeWazo(), postes, users, keys: () => keys, announce: () => announce, fwd: () => fwd, dnd: () => dnd };
}
module.exports = { createWazo, T };
