// Faux Wazo complet et à mémoire, un par client : configuration (fake-confd), lignes,
// téléphones, touches, provd et création de client. Sert aux essais de la liaison
// Synapse, et derrière un petit serveur HTTP à l'essai complet Synapse vers Telora.
const { fakeConfd, J } = require('./fake-confd');

function fakeTelephonie() {
  const tenants = new Map(), configs = { defaultconfigdevice: { id: 'defaultconfigdevice', raw_config: {} } }, provKeys = {};
  let seq = 0;
  const err = (status, m) => Object.assign(new Error(`${m} (${status})`), { status });
  const tenant = (t) => {
    if (!tenants.has(t)) {
      const S = fakeConfd();
      for (const k of ['users', 'groups', 'queues', 'ivr', 'voicemails', 'incalls', 'schedules', 'extensions']) S.db[k].length = 0;
      S.db.fallbacks = {}; S.sounds = [];
      tenants.set(t, { S, devices: [], lines: new Map(), funckeys: {}, contexts: [], outcalls: [], trunks: [], exts: [], template: { uuid: `tpl-${t}`, label: 'global', endpoint_section_options: [] } });
    }
    return tenants.get(t);
  };
  const lineOf = (T, u) => {
    if (!T.lines.has(u.id)) T.lines.set(u.id, { id: u.id, device_id: null, position: 1, endpoint_sip: { name: `sip${u.id}` } });
    const l = T.lines.get(u.id);
    return { ...l, extensions: T.S.db.extensions.filter((e) => e.own === `users:${u.id}`).map((e) => ({ id: e.id, exten: e.exten, context: e.context })), users: [{ uuid: u.uuid, firstname: u.firstname, lastname: u.lastname }] };
  };
  async function call(method, path, { tenant: t, body } = {}) {
    const [p, qs] = path.split('?'); let m;
    if (p === '/auth/0.1/tenants' && method === 'POST') { const uuid = `00000000-0000-4000-9000-${String(++seq).padStart(12, '0')}`; tenant(uuid); return { uuid }; }
    if (p.startsWith('/auth/0.1/tenants/')) { tenants.delete(p.split('/').pop()); return; }
    if (p.startsWith('/amid/') || p === '/calld/1.0/trunks') return p.startsWith('/amid') ? [] : { items: [] };
    const T = tenant(t), a = p.split('/').slice(3), S = T.S;
    if (p === '/confd/1.1/provisioning/networking') return { provision_http_base_url: 'http://prov.test' };
    if (a[0] === 'endpoints') { if (method === 'GET') return a[2] === 'templates' && a[3] ? T.template : { items: [T.template] }; Object.assign(T.template, body); return; }
    if (a[0] === 'contexts' && t) {
      if (method === 'POST') { const c = { id: ++seq, name: `ctx-${body.type}`, contexts: [], ...body }; T.contexts.push(c); return c; }
      if (method === 'GET') { const l = T.contexts.filter((c) => !qs || !new URLSearchParams(qs).get('type') || c.type === new URLSearchParams(qs).get('type')); return a[1] ? T.contexts.find((c) => c.id === Number(a[1])) : { items: l }; }
      Object.assign(T.contexts.find((c) => c.id === Number(a[1])), body); return;
    }
    if (a[0] === 'outcalls') {
      if (method === 'POST') { const o = { id: ++seq, extensions: [], trunks: [], ...body }; T.outcalls.push(o); return o; }
      if (method === 'GET') return a[1] ? T.outcalls.find((o) => o.id === Number(a[1])) : { items: T.outcalls };
      return;
    }
    if (a[0] === 'trunks') return { items: T.trunks };
    if (a[0] === 'devices') {
      const mine = (id) => T.devices.find((d) => d.id === id) ?? (() => { throw err(404, 'poste introuvable'); })();
      if (a[1] === 'unallocated') return { items: [] };
      if (!a[1] && method === 'POST') { if (T.devices.some((d) => d.mac === body.mac)) throw err(400, 'MAC déjà prise'); const d = { id: String(++seq).padStart(32, '0'), template_id: 'defaultconfigdevice', status: 'not_configured', ...body }; T.devices.push(d); return d; }
      if (!a[1]) { const s = new URLSearchParams(qs).get('search'); return { items: J(T.devices.filter((d) => !s || d.mac === s)) }; }
      if (a[2] === 'synchronize') { mine(a[1]); return; }
      if (a[2] === 'lines') { mine(a[1]); return { items: [...T.lines.values()].filter((l) => l.device_id === a[1]).map((l) => ({ line_id: l.id, device_id: a[1] })) }; }
      if (method === 'DELETE') { T.devices.splice(T.devices.indexOf(mine(a[1])), 1); return; }
      if (method === 'PUT') { Object.assign(mine(a[1]), body); return; }
      return J(mine(a[1]));
    }
    if (a[0] === 'lines') {
      const all = S.db.users.map((u) => lineOf(T, u));
      if (!a[1]) return { items: all };
      const l = all.find((x) => x.id === Number(a[1])); if (!l) throw err(404, 'ligne introuvable');
      const raw = T.lines.get(l.id);
      if (a[2] === 'devices') { const d = T.devices.find((x) => x.id === a[3]); if (!d) throw err(404, 'poste introuvable'); if (method === 'DELETE') raw.device_id = null; else { if (raw.device_id && raw.device_id !== d.id) throw err(400, 'ligne déjà associée'); raw.device_id = d.id; d.status = 'configured'; } return; }
      if (method === 'PUT') { Object.assign(raw, body); return; }
      return l;
    }
    if (a[0] === 'users' && a[2] === 'funckeys') {
      const u = S.db.users.find((x) => x.uuid === a[1]); if (!u) throw err(404, 'utilisateur introuvable');
      if (method === 'GET') return { keys: J(T.funckeys[a[1]] ?? {}) };
      if (method === 'PUT') { if (a[3]) (T.funckeys[a[1]] ??= {})[a[3]] = J(body); else T.funckeys[a[1]] = J(body.keys); return; }
      if (a[3]) delete T.funckeys[a[1]]?.[a[3]];
      return;
    }
    if (a[0] === 'extensions' && method === 'POST' && body.exten?.startsWith('_')) return { id: ++seq, ...body };
    if (method === 'GET') return S.wazo.get(path, t);
    if (method === 'POST') return S.wazo.post(path, body ?? {}, t);
    if (method === 'PUT') return S.wazo.put(path, body ?? {}, t);
    return S.wazo.call(method, path);
  }
  async function provd(method, path, body, t) {
    let m;
    if (path === '/configure/provisioning_key') { if (method === 'PUT') { provKeys[t] = body.param.value; return; } return { param: { value: provKeys[t] ?? null } }; }
    if (path === '/configure/http_auth_strategy') return { param: { value: 'url_key' } };
    if (path.startsWith('/dev_mgr/')) return method === 'POST' ? undefined : { device: {} };
    if (path === '/cfg_mgr/configs' && method === 'POST') { configs[body.config.id] = body.config; return { id: body.config.id }; }
    if ((m = path.match(/^\/cfg_mgr\/configs\/(.+)$/))) {
      if (!configs[m[1]]) throw err(404, 'configuration introuvable');
      if (method === 'DELETE') { delete configs[m[1]]; return; }
      if (method === 'PUT') { configs[m[1]] = body.config; return; }
      return { config: J(configs[m[1]]) };
    }
    throw err(404, `provd ${method} ${path}`);
  }
  const wazo = { call, provd, get: (p, t) => call('GET', p, { tenant: t }), post: (p, b, t) => call('POST', p, { tenant: t, body: b }), put: (p, b, t) => call('PUT', p, { tenant: t, body: b }), del: (p, t) => call('DELETE', p, { tenant: t }), endpointStates: async () => new Map() };
  return { wazo, tenants, tenant, configs };
}
module.exports = { fakeTelephonie };
