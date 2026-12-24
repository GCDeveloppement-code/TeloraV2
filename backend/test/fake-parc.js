// Faux parc de plusieurs clients pour la vue du parc : lignes, équipements, états SIP,
// paquets logiciels et envois, sans aucun vrai poste. Sert aux tests et à l'e2e.
const id = (n) => n.toString(16).padStart(32, '0');
function createParc({ gone = new Set() } = {}) {
  const P1 = { id: 'p1', name: 'VIP Telecom', color: '#3563C9' }, P2 = { id: 'p2', name: 'Ouest Com', color: '#C2410C' };
  const clients = [
    ['11111111-1111-4111-8111-111111111111', 'Cabinet médical des Arcades', P1, 'T1'], ['c2', 'Garage du Lac', P1, 'T2'], ['c3', 'Menuiserie Hérault', P2, 'T3'], ['c4', 'Hôtel de la Gare', P2, 'T4'],
  ].map(([i, name, partner, wazoTenantUuid]) => ({ id: i, name, partner, partnerId: partner.id, wazoTenantUuid, meta: { note: i } }));
  const tenants = Object.fromEntries(clients.map((c) => [c.wazoTenantUuid, { devices: [], lines: [] }])), states = new Map(), calls = [], logs = [], fail = new Set();
  let seq = 0;
  const add = (t, did, dev, list) => {
    tenants[t].devices.push({ id: did, mac: `80:5e:c0:00:00:${String(tenants[t].devices.length).padStart(2, '0')}`, status: 'configured', vendor: 'Yealink', model: 'T46S', version: '66.86.0.15', plugin: 'wazo-yealink-v86', ip: '90.1.1.1', ...dev });
    for (const [ext, who, st] of list) { const name = `sip${++seq}`; tenants[t].lines.push({ id: seq, device_id: did, endpoint_sip: { name }, extensions: [{ exten: ext }], users: [{ firstname: who, lastname: '' }] }); if (st) states.set(name, st); }
  };
  const UP = 'Not in use', OFF = 'Unavailable';
  // T1 : le poste 101 en panne seul, 102 en communication avec un logiciel ancien, une borne à moitié muette.
  add('T1', 'a'.repeat(32), {}, [['101', 'Accueil', OFF]]);
  add('T1', id(2), {}, [['102', 'Dr Caillaud', 'In use']]);
  add('T1', 'b0'.repeat(16), { model: 'W70B', version: '146.85.0.35' }, [['120', 'Atelier', UP], ['121', 'Livraison', OFF]]);
  // T2 : tout le site est coupé.
  for (let i = 0; i < 4; i++) add('T2', id(20 + i), { ip: '90.2.2.2', version: '66.86.0.160' }, [[String(201 + i), ['Comptoir', 'Atelier', 'Bureau', 'Magasin'][i], OFF]]);
  // T3 : réglages non appliqués, logiciel ancien, poste jamais branché, poste non configuré.
  add('T3', id(30), { version: '66.86.0.160' }, [['301', 'Nadia Hérault', UP]]);
  add('T3', id(31), {}, [['302', 'Bureau d’études', UP]]);
  add('T3', id(32), { ip: null, vendor: null, model: null, version: null }, [['303', 'Nouvel arrivant', null]]);
  add('T3', id(33), { status: 'not_configured', vendor: 'Fanvil', model: 'X4U', plugin: 'wazo-fanvil', version: '2.12.4' }, [['304', 'Atelier 2', OFF]]);
  // T4 : tout va bien.
  add('T4', id(40), { version: '66.86.0.160' }, [['401', 'Réception', UP]]);
  const pkgs = { 'T46S-fw': { version: '66.86.0.160' }, 'T46S-ddphone': { version: '66.87.0.1' }, 'W70B-fw': { version: '146.85.0.35' }, 'T54W-fw': { version: '96.86.0.90' } };
  const wazo = {
    endpointStates: async () => new Map(states),
    get: async (p, t) => {
      const m = p.match(/\/devices\/(\w+)\/synchronize$/);
      if (m) { if (fail.has(m[1])) throw new Error('refus'); calls.push(['sync', m[1], t]); return {}; }
      if (gone.has(t)) throw new Error('illisible');
      return { items: structuredClone(p.includes('/lines') ? tenants[t].lines : tenants[t].devices) };
    },
    provd: async (method, p, body) => {
      if (method === 'GET') return { pkgs };
      if (fail.has(body.id)) throw new Error('refus');
      calls.push(['reconf', body.id]); return {};
    },
    post: async (p, body) => { calls.push(['notify', body.Endpoint, body.Variable[0]]); return [{ Response: 'Success' }]; },
  };
  const downs = new Map(), sync = [{ deviceId: id(30), clientId: 'c3', state: 'envoye', at: new Date(Date.now() - 3 * 3600_000), lastFetchAt: null, err: null }];
  const prisma = {
    client: { findMany: async () => clients, findUnique: async ({ where }) => clients.find((c) => c.id === where.id) ?? null, update: async ({ where, data }) => Object.assign(clients.find((c) => c.id === where.id), data) },
    deviceSync: { findMany: async () => sync },
    posteDown: {
      findMany: async () => [...downs.values()], createMany: async ({ data }) => { for (const d of data) if (!downs.has(d.deviceId)) downs.set(d.deviceId, d); },
      deleteMany: async ({ where }) => { for (const x of where.deviceId.in) downs.delete(x); },
    },
  };
  return { id, clients, tenants, states, calls, logs, fail, gone, downs, sync, pkgs, wazo, prisma, audit: { log: async (e) => { logs.push(e); } } };
}
module.exports = { createParc };
