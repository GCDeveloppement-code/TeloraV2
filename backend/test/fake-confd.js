// Faux confd avec mémoire, aussi strict que le vrai sur les liens : une destination
// ou un membre qui n'existe pas, ou un numéro déjà pris, fait échouer l'appel.
const J = (o) => JSON.parse(JSON.stringify(o));
const all = (n) => Array.from({ length: n }, (_, i) => i + 1);

function fakeConfd() {
  let seq = 100;
  const db = { users: [], groups: [], queues: [], ivr: [], voicemails: [], incalls: [], schedules: [], extensions: [], fallbacks: {} };
  const S = { db, log: [], failOn: null };
  const fail = (code, m) => { throw new Error(`${m} (${code})`); };
  const get1 = (t, id) => db[t].find((x) => String(x.id) === String(id) || x.uuid === id) ?? fail(404, `${t} ${id} introuvable`);
  const KIND = { group: ['groups', 'group_id'], queue: ['queues', 'queue_id'], ivr: ['ivr', 'ivr_id'], voicemail: ['voicemails', 'voicemail_id'], user: ['users', 'user_id'] };
  const dest = (d) => { if (d && KIND[d.type]) { const [t, k] = KIND[d.type]; if (!db[t].some((x) => x.id === d[k])) fail(400, `destination ${d.type} ${d[k]} inconnue`); } };
  const exten = (e) => ({ id: e.id, exten: e.exten, context: e.context });
  const view = (t, o) => {
    const r = J(o);
    if (t === 'groups' || t === 'queues') { r.extensions = db.extensions.filter((e) => e.own === `${t}:${o.id}`).map(exten); r.members = { users: o.m.map((uuid, i) => ({ uuid, priority: i })) }; delete r.m; }
    if (t === 'groups') r.fallbacks = db.fallbacks[`groups:${o.id}`] ?? { noanswer_destination: null };
    if (t === 'queues') r.options ??= [];
    if (t === 'incalls') r.extensions = db.extensions.filter((e) => e.own === `incalls:${o.id}`).map(exten);
    if (t === 'users') { r.lines = [{ id: o.id, extensions: db.extensions.filter((e) => e.own === `users:${o.id}`).map(exten) }]; const v = db.voicemails.find((x) => x.user === o.uuid); r.voicemail = v ? { id: v.id } : null; }
    if (t === 'voicemails') { r.users = o.user ? [{ uuid: o.user }] : []; delete r.user; }
    return r;
  };
  const attach = (id, own) => { const e = get1('extensions', id); if (e.own && e.own !== own) fail(400, `extension ${e.exten} déjà prise`); e.own = own; };
  const newExt = (x, context, own = null) => { if (db.extensions.some((e) => e.exten === x && e.context === context)) fail(400, `extension ${x} existe déjà`); const e = { id: ++seq, exten: x, context, own }; db.extensions.push(e); return e; };
  S.newExt = newExt;
  const W = {
    async get(p) {
      const [path, q] = p.split('?'), a = path.split('/').slice(3), t = a[0];
      if (t === 'contexts') return { items: [{ id: 1, name: 'ctx', user_ranges: [{ start: '100', end: '199' }], group_ranges: [{ start: '600', end: '699' }], queue_ranges: [{ start: '700', end: '799' }] }] };
      if (t === 'extensions' && !a[1]) { const x = new URLSearchParams(q); return { items: db.extensions.filter((e) => e.exten === x.get('exten') && e.context === x.get('context')).map((e) => { const [k, id] = (e.own ?? '').split(':'); return { ...exten(e), ...(k === 'groups' ? { group: { id, label: get1('groups', id).label } } : k === 'queues' ? { queue: { id } } : k === 'users' ? { lines: [{ id }] } : {}) }; }) }; }
      if (t === 'sounds') return { items: [{ name: 'telora', files: S.sounds.map((n) => ({ name: n, formats: [{ path: `/s/${n}.wav` }] })) }] };
      if (!db[t]) return { items: [] };
      if (!a[1]) return { items: db[t].map((o) => view(t, o)) };
      const o = get1(t, a[1]);
      if (a[2] === 'fallbacks') return J(db.fallbacks[`${t}:${o.id}`] ?? { noanswer_destination: null });
      return view(t, o);
    },
    async post(p, b = {}) {
      S.log.push(`POST ${p}`); if (S.failOn?.('POST', p, b)) fail(500, 'panne');
      const a = p.split('/').slice(3), t = a[0];
      if (!db[t]) return { id: ++seq, uuid: `uuid-${seq}` }; // interception : pas suivie ici
      if (t === 'extensions') return exten(newExt(b.exten, b.context));
      if (t === 'users' && a[2] === 'voicemails') { const u = get1('users', a[1]); const v = { id: ++seq, name: b.name, number: b.number, user: u.uuid, email: null }; db.voicemails.push(v); return view('voicemails', v); }
      const o = { id: ++seq, uuid: `uuid-${seq}`, ...J(b) }; delete o.lines;
      [b.destination, b.closed_destination].forEach(dest);
      if (t === 'groups' || t === 'queues') o.m = [];
      if (t === 'incalls') o.schedules = [];
      db[t].push(o);
      if (t === 'users') for (const l of b.lines ?? []) for (const e of l.extensions) newExt(e.exten, e.context, `users:${o.id}`);
      return view(t, o);
    },
    async put(p, b = {}) {
      S.log.push(`PUT ${p}`); if (S.failOn?.('PUT', p, b)) fail(500, 'panne');
      const a = p.split('/').slice(3), t = a[0]; if (!db[t]) return;
      const o = get1(t, a[1]);
      if (a[2] === 'fallbacks') { dest(b.noanswer_destination); db.fallbacks[`${t}:${o.id}`] = J(b); return; }
      if (a[2] === 'members' && a[3] === 'users') { if (a[4]) { get1('users', a[4]); o.m.push(a[4]); } else { b.users.forEach((u) => get1('users', u.uuid)); o.m = b.users.map((u) => u.uuid); } return; }
      if (a[2] === 'extensions') return attach(a[3], `${t}:${o.id}`);
      if (a[2] === 'schedules') { get1('schedules', a[3]); o.schedules = [{ id: Number(a[3]) }]; return; }
      if (a[2] === 'voicemails') { get1('voicemails', a[3]).user = o.uuid; return; }
      if (t === 'extensions') { if (db.extensions.some((e) => e !== o && e.exten === b.exten && e.context === b.context)) fail(400, `extension ${b.exten} existe déjà`); }
      [b.destination, b.closed_destination, b.timeout_destination, b.invalid_destination, ...(b.choices ?? []).map((c) => c.destination), ...(b.exceptional_periods ?? []).map((x) => x.destination)].forEach(dest);
      const { extensions: _e, members: _m, lines: _l, users: _u, voicemail: _v, fallbacks: _f, ...rest } = J(b); Object.assign(o, rest);
    },
    async call(m, p) {
      S.log.push(`${m} ${p}`); if (S.failOn?.(m, p)) fail(500, 'panne');
      const a = p.split('?')[0].split('/').slice(3), t = a[0]; if (!db[t]) return;
      const o = get1(t, a[1]);
      if (a[2] === 'extensions') { get1('extensions', a[3]).own = null; return; }
      if (a[2] === 'members') { o.m = o.m.filter((x) => x !== a[4]); return; }
      if (a[2] === 'schedules') { o.schedules = []; return; }
      if (a[2] === 'voicemails') { db.voicemails.forEach((v) => { if (v.user === o.uuid) v.user = null; }); return; }
      db[t] = db[t].filter((x) => x !== o); db.extensions = db.extensions.filter((e) => e.own !== `${t}:${o.id}`);
      if (t === 'users') { db.voicemails = db.voicemails.filter((v) => v.user !== o.uuid); for (const g of [...db.groups, ...db.queues]) g.m = g.m.filter((x) => x !== o.uuid); }
    },
    async del(p) { return W.call('DELETE', p); },
  };
  S.sounds = ['accueil']; S.wazo = W; S.all = all;
  // Un petit client : trois postes, un groupe, une file, un SVI, une boîte partagée, un numéro.
  const user = (n, first, x) => { const u = { id: n, uuid: `${n}2222222-aaaa-4aaa-8aaa-00000000000${n}`, firstname: first, lastname: '', email: null, mobile_phone_number: null, outgoing_caller_id: 'default' }; db.users.push(u); newExt(x, 'ctx', `users:${n}`); return u; };
  S.user = user;
  const [a, b, c] = [user(1, 'Anne', '101'), user(2, 'Bruno', '102'), user(3, 'Chloé', '103')];
  db.voicemails.push({ id: 7, name: 'Anne', number: '101', user: a.uuid, email: null }, { id: 8, name: 'Accueil', number: '8600', user: null, email: null });
  db.groups.push({ id: 11, uuid: 'grp-11', name: 'grp-1', label: 'Équipe', ring_strategy: 'all', timeout: 20, music_on_hold: null, m: [a.uuid, b.uuid] });
  db.fallbacks['groups:11'] = { noanswer_destination: { type: 'voicemail', voicemail_id: 8 } };
  db.queues.push({ id: 21, uuid: 'q-21', name: 'file-1', label: 'Attente', timeout: 120, options: [['strategy', 'leastrecent']], music_on_hold: null, m: [c.uuid] });
  db.ivr.push({ id: 31, name: 'Menu', greeting_sound: null, menu_sound: 'x', choices: [{ exten: '1', destination: { type: 'group', group_id: 11 } }, { exten: '2', destination: { type: 'queue', queue_id: 21 } }], timeout_destination: { type: 'hangup' }, invalid_destination: null });
  db.schedules.push({ id: 41, name: 'Bureaux', timezone: 'Europe/Paris', closed_destination: { type: 'voicemail', voicemail_id: 8 }, open_periods: [{ hours_start: '09:00', hours_end: '18:00', week_days: [1, 2, 3, 4, 5], month_days: all(31), months: all(12) }], exceptional_periods: [] });
  db.incalls.push({ id: 51, destination: { type: 'ivr', ivr_id: 31 }, schedules: [{ id: 41 }], description: null });
  newExt('601', 'ctx', 'groups:11'); newExt('701', 'ctx', 'queues:21'); newExt('0241873012', 'from-extern', 'incalls:51');
  return S;
}
module.exports = { fakeConfd, J };
