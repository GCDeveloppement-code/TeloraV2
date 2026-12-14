// Base (partenaires, clients) et Wazo (tenants, contextes) en mémoire pour
// tester le vrai DirectoryService : tests unitaires et parcours e2e de la CI.
const { BadGatewayException } = require('@nestjs/common');

function fakeDirectory({ partners = [], clients = [], failContext = false } = {}) {
  const calls = [], tenants = new Set();
  let n = 0;
  const eq = (row, where) => Object.entries(where).every(([k, v]) => row[k] === v);
  const uniq = (rows, row, keys) => {
    for (const k of keys) if (row[k] != null && rows.some((r) => r.id !== row.id && r[k] === row[k])) throw Object.assign(new Error('unique'), { code: 'P2002' });
  };
  const table = (rows, keys) => ({
    findUnique: async ({ where }) => rows.find((r) => eq(r, where)) ?? null,
    findFirst: async ({ where }) => rows.find((r) => eq(r, where)) ?? null,
    create: async ({ data }) => { const r = { id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, ...data }; uniq(rows, r, keys); rows.push(r); return r; },
    update: async ({ where, data }) => { const r = rows.find((x) => x.id === where.id); uniq(rows, { ...r, ...data }, keys); Object.assign(r, data); return r; },
  });
  const db = { partner: table(partners, ['name', 'slug', 'synapseId']), client: table(clients, ['synapseId', 'wazoTenantUuid']) };
  // Contextes, sorties et extensions par tenant : de quoi préparer la sortie d'un nouveau client.
  const ctxs = [], outcalls = [], exts = [];
  let cid = 0, oid = 0, eid = 0;
  const wazo = {
    post: async (path, body, tenant) => {
      calls.push(['POST', path, tenant ?? null, body]);
      if (path === '/auth/0.1/tenants') { const uuid = `tenant-${tenants.size + 1}`; tenants.add(uuid); return { uuid }; }
      if (path === '/confd/1.1/contexts') {
        if (failContext) throw new BadGatewayException('Wazo a refusé la demande (400 sur POST /confd/1.1/contexts)');
        const c = { id: ++cid, name: `ctx-${body.type}-${tenant}`, type: body.type, tenant, contexts: [] }; ctxs.push(c); return c;
      }
      if (path === '/confd/1.1/outcalls') { const o = { id: ++oid, ...body, tenant, extensions: [], trunks: [] }; outcalls.push(o); return o; }
      if (path === '/confd/1.1/extensions') { const e = { id: ++eid, ...body, tenant }; exts.push(e); return e; }
      throw new Error('route inattendue ' + path);
    },
    get: async (path, tenant) => {
      calls.push(['GET', path, tenant ?? null]);
      const p = path.split('?')[0]; let m;
      if (p === '/confd/1.1/contexts') return { items: ctxs.filter((c) => c.tenant === tenant) };
      if ((m = p.match(/^\/confd\/1\.1\/contexts\/(\d+)$/))) return ctxs.find((c) => c.id === Number(m[1]));
      if (p === '/confd/1.1/outcalls') return { items: outcalls.filter((o) => o.tenant === tenant) };
      throw new Error('route inattendue GET ' + path);
    },
    put: async (path, body, tenant) => {
      calls.push(['PUT', path, tenant ?? null, body]);
      let m;
      if ((m = path.match(/^\/confd\/1\.1\/contexts\/(\d+)\/contexts$/))) { ctxs.find((c) => c.id === Number(m[1])).contexts = body.contexts; return; }
      if ((m = path.match(/^\/confd\/1\.1\/outcalls\/(\d+)\/extensions\/(\d+)$/))) {
        const e = exts.find((x) => x.id === Number(m[2])); outcalls.find((o) => o.id === Number(m[1])).extensions.push({ id: e.id, exten: e.exten, context: e.context, ...body }); return;
      }
      throw new Error('route inattendue PUT ' + path);
    },
    del: async (path) => { calls.push(['DELETE', path]); tenants.delete(path.split('/').pop()); },
  };
  return { db, wazo, partners, clients, calls, tenants, ctxs, outcalls };
}
module.exports = { fakeDirectory };
