// Faux wazo-calld (appels et applications) pour les essais réels. Les réponses suivent
// wazo-calld : l'appel de Telora, puis la jambe Local qui parcourt la route, puis les postes.
function createCalls({ lines, incalls, states, script } = {}) {
  const L = lines ?? [
    { id: 10, extensions: [{ exten: '101' }], users: [{ uuid: 'u-101', firstname: 'Accueil', lastname: '' }], endpoint_sip: { name: 'sip0' } },
    { id: 11, extensions: [{ exten: '102' }], users: [{ uuid: 'u-102', firstname: 'Dr', lastname: 'Lefèvre' }], endpoint_sip: { name: 'sip1' } },
    { id: 12, extensions: [{ exten: '110' }], users: [], endpoint_sip: { name: 'sip2' } },
    { id: 13, extensions: [{ exten: '103' }], users: [{ uuid: 'u-103', firstname: 'Dr', lastname: 'Morin' }], endpoint_sip: { name: 'sip3' } }];
  const I = incalls ?? [{ id: 1, extensions: [{ exten: '0241873012', context: 'ctx-incall' }] }];
  const apps = []; let n = 0, conv = null, at = 0;
  const iso = () => new Date(1e12 + at++ * 1000).toISOString();
  const other = { call_id: 'autre', conversation_id: 'autre', status: 'Up', line_id: 10, creation_time: iso() };
  const F = {
    sent: [], calls: [other], ready: true, refuse: false, stuck: false, blind: false,
    ringLine: (line) => F.calls.push({ call_id: `p-${line}`, conversation_id: conv, status: 'Ringing', line_id: line, creation_time: iso() }),
    up: () => { F.calls.filter((c) => c.conversation_id === conv && !c.line_id).forEach((c) => { c.status = 'Up'; }); },
    answer: (line) => { F.calls = F.calls.filter((c) => c.conversation_id !== conv || !c.line_id || c.line_id === line); F.calls.forEach((c) => { if (c.conversation_id === conv) c.status = 'Up'; }); },
    end: () => { F.calls = F.calls.filter((c) => c.conversation_id !== conv); },
    wazo: {
      endpointStates: async () => new Map(states ?? [['sip0', 'Not in use'], ['sip1', 'Unavailable'], ['sip3', 'Not in use']]),
      async get(p, t) {
        const q = p.split('?')[0];
        if (q === '/confd/1.1/lines') return { items: L };
        if (q === '/confd/1.1/incalls') return { items: I };
        if (q === '/confd/1.1/moh') return { items: [{ name: 'moh-1' }] };
        if (q === '/confd/1.1/applications') return { items: apps.filter((a) => a.t === t) };
        if (q.startsWith('/calld/1.0/applications/')) { if (!F.ready) throw new Error('404'); return {}; }
        if (q === '/calld/1.0/calls') { if (F.blind) throw new Error('Wazo injoignable'); return { items: F.calls.map((c) => ({ ...c })) }; }
        throw new Error(`GET ${p}`);
      },
      async post(p, b, t) {
        if (F.refuse) throw new Error('Wazo a refusé la demande');
        F.sent.push({ m: 'POST', p, b, t });
        if (p === '/confd/1.1/applications') { const a = { uuid: `app-${apps.length + 1}`, t, ...b }; apps.push(a); return a; }
        const id = `call-${++n}`; conv = id;
        if (p === '/calld/1.0/calls') { F.calls.push({ call_id: id, conversation_id: id, status: 'Ringing', line_id: b.source.line_id, creation_time: iso() }); script?.(F, 'poste', b); return { call_id: id, conversation_id: id }; }
        F.calls.push({ call_id: id, conversation_id: id, status: 'Down', creation_time: iso() }, { call_id: `${id}-leg2`, conversation_id: id, status: 'Ring', creation_time: iso() });
        script?.(F, 'route', b); return { id, conversation_id: id };
      },
      async put(p, b, t) { F.sent.push({ m: 'PUT', p, b, t }); F.onKey?.(p); },
      async del(p) { if (F.stuck) throw new Error('Wazo a refusé la demande'); F.sent.push({ m: 'DELETE', p }); F.end(); },
    },
  };
  return F;
}
module.exports = { createCalls };
