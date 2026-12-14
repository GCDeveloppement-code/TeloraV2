// Faux Wazo du raccordement opérateur (contextes, trunks, endpoints SIP, sorties,
// extensions, renvois, statut calld) : tests unitaires et maquette e2e.
const T = 'tenant-x';
function fakeRaccordement() {
  const s = {
    ctxs: [{ id: 1, name: 'ctx-int', type: 'internal', contexts: [] }, { id: 2, name: 'ctx-in', type: 'incall', contexts: [] }],
    trunks: [], eps: {}, outcalls: [], exts: [], status: new Map(),
    users: [{ id: 1, uuid: 'u1', firstname: 'Accueil', lastname: '' }, { id: 2, uuid: 'u2', firstname: 'Dr', lastname: 'Morin' }],
    fallbacks: { u2: { noanswer_destination: { type: 'outcall', outcall_id: 1, exten: '0612345678' } } },
    forwards: { u1: { unconditional: { enabled: true, destination: '0612345678' }, busy: { enabled: false }, noanswer: { enabled: false } } },
    calls: [],
  };
  let n = 100;
  const nf = () => Object.assign(new Error('404'), { getStatus: () => 404 });
  const outcallView = (o) => ({ ...o, trunks: o.trunks.map((id) => { const t = s.trunks.find((x) => x.id === id); return { id, endpoint_sip: t?.endpoint_sip }; }) });
  async function call(method, path, opts = {}) {
    s.calls.push(`${method} ${path}`);
    const p = path.split('?')[0]; const b = opts.body; let m;
    if (method === 'GET') {
      if (p === '/confd/1.1/contexts') return { items: s.ctxs };
      if ((m = p.match(/^\/confd\/1\.1\/contexts\/(\d+)$/))) return s.ctxs.find((c) => c.id === Number(m[1]));
      if (p === `/confd/1.1/tenants/${T}`) return { uuid: T, global_sip_template_uuid: 'tpl-g', registration_trunk_sip_template_uuid: 'tpl-reg' };
      if (p === '/confd/1.1/sip/transports') return { items: [{ uuid: 'tr-udp', name: 'transport-udp' }, { uuid: 'tr-wss', name: 'transport-wss' }] };
      if (p === '/confd/1.1/trunks') return { items: s.trunks.map((t) => ({ ...t, outcalls: s.outcalls.filter((o) => o.trunks.includes(t.id)).map((o) => ({ id: o.id, name: o.name })) })) };
      if ((m = p.match(/^\/confd\/1\.1\/trunks\/(\d+)$/))) { const t = s.trunks.find((x) => x.id === Number(m[1])); if (!t) throw nf(); return t; }
      if (p === '/confd/1.1/endpoints/sip/templates') return { items: [{ uuid: 'tpl-g', label: 'global' }, { uuid: 'tpl-reg', label: 'registration_trunk' }, { uuid: 'tpl-wb', label: 'webrtc' }] };
      if ((m = p.match(/^\/confd\/1\.1\/endpoints\/sip\/([\w-]+)$/))) return JSON.parse(JSON.stringify(s.eps[m[1]]));
      if (p === '/confd/1.1/outcalls') return { items: s.outcalls.map(outcallView) };
      if ((m = p.match(/^\/confd\/1\.1\/outcalls\/(\d+)$/))) return outcallView(s.outcalls.find((o) => o.id === Number(m[1])));
      if (p === '/confd/1.1/extensions') return { items: s.exts };
      if (p === '/confd/1.1/users') return { items: s.users };
      if (p === '/confd/1.1/lines') return { items: [{ id: 1, context: 'ctx-int' }] };
      if ((m = p.match(/^\/confd\/1\.1\/users\/(\w+)\/fallbacks$/))) return s.fallbacks[m[1]] ?? { noanswer_destination: null };
      if ((m = p.match(/^\/confd\/1\.1\/users\/(\w+)\/forwards$/))) return s.forwards[m[1]] ?? null;
      if (p === '/calld/1.0/trunks') return { items: [...s.status.entries()].map(([id, r]) => ({ id, registered: r, current_call_count: 0 })) };
    }
    if (method === 'POST') {
      if (p === '/confd/1.1/contexts') { const c = { id: ++n, name: `ctx-${b.type}`, type: b.type, contexts: [] }; s.ctxs.push(c); return c; }
      if (p === '/confd/1.1/trunks') { const t = { id: ++n, ...b, endpoint_sip: null }; s.trunks.push(t); return t; }
      if (p === '/confd/1.1/endpoints/sip') { const uuid = `ep-${++n}`; s.eps[uuid] = { uuid, ...b }; return { uuid }; }
      if (p === '/confd/1.1/outcalls') { const o = { id: ++n, ...b, trunks: [], extensions: [] }; s.outcalls.push(o); return o; }
      if (p === '/confd/1.1/extensions') {
        if (s.exts.some((e) => e.exten === b.exten && e.context === b.context)) throw new Error('400 existe déjà');
        const e = { id: ++n, ...b }; s.exts.push(e); return e;
      }
    }
    if (method === 'PUT') {
      if ((m = p.match(/^\/confd\/1\.1\/contexts\/(\d+)\/contexts$/))) { s.ctxs.find((c) => c.id === Number(m[1])).contexts = b.contexts.map((x) => ({ ...x })); return; }
      if ((m = p.match(/^\/confd\/1\.1\/trunks\/(\d+)\/endpoints\/sip\/([\w-]+)$/))) { const ep = s.eps[m[2]]; s.trunks.find((t) => t.id === Number(m[1])).endpoint_sip = { uuid: ep.uuid, name: ep.name, label: ep.label }; return; }
      if ((m = p.match(/^\/confd\/1\.1\/trunks\/(\d+)$/))) { Object.assign(s.trunks.find((t) => t.id === Number(m[1])), b); return; }
      if ((m = p.match(/^\/confd\/1\.1\/endpoints\/sip\/([\w-]+)$/))) { s.eps[m[1]] = { ...s.eps[m[1]], ...b }; return; }
      if ((m = p.match(/^\/confd\/1\.1\/outcalls\/(\d+)\/trunks$/))) { s.outcalls.find((o) => o.id === Number(m[1])).trunks = b.trunks.map((t) => t.id); return; }
      if ((m = p.match(/^\/confd\/1\.1\/outcalls\/(\d+)\/extensions\/(\d+)$/))) {
        const o = s.outcalls.find((x) => x.id === Number(m[1])); const e = s.exts.find((x) => x.id === Number(m[2]));
        o.extensions = o.extensions.filter((x) => x.id !== e.id).concat([{ id: e.id, exten: e.exten, context: e.context, ...b }]); return;
      }
      if ((m = p.match(/^\/confd\/1\.1\/outcalls\/(\d+)$/))) { Object.assign(s.outcalls.find((o) => o.id === Number(m[1])), b); return; }
      if ((m = p.match(/^\/confd\/1\.1\/users\/(\w+)\/fallbacks$/))) { s.fallbacks[m[1]] = b; return; }
    }
    if (method === 'DELETE') {
      if ((m = p.match(/^\/confd\/1\.1\/outcalls\/(\d+)\/extensions\/(\d+)$/))) { const o = s.outcalls.find((x) => x.id === Number(m[1])); o.extensions = o.extensions.filter((x) => x.id !== Number(m[2])); return; }
      if ((m = p.match(/^\/confd\/1\.1\/extensions\/(\d+)$/))) { s.exts = s.exts.filter((x) => x.id !== Number(m[1])); return; }
      if ((m = p.match(/^\/confd\/1\.1\/outcalls\/(\d+)$/))) { s.outcalls = s.outcalls.filter((x) => x.id !== Number(m[1])); return; }
      if ((m = p.match(/^\/confd\/1\.1\/trunks\/(\d+)$/))) { const t = s.trunks.find((x) => x.id === Number(m[1])); if (t?.endpoint_sip) delete s.eps[t.endpoint_sip.uuid]; s.trunks = s.trunks.filter((x) => x !== t); return; }
    }
    throw new Error(`Faux Wazo : ${method} ${path} non prévu`);
  }
  const wazo = { call, get: (p, t) => call('GET', p, { tenant: t }), post: (p, b, t) => call('POST', p, { tenant: t, body: b }), put: (p, b, t) => call('PUT', p, { tenant: t, body: b }), del: (p, t) => call('DELETE', p, { tenant: t }) };
  return { s, wazo };
}
module.exports = { fakeRaccordement, T };
