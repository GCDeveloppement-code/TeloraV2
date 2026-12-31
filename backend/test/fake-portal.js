// Base en mémoire de l'espace client (accès, sessions, fermetures) et config publiée factice,
// pour les tests et la CI. Ne couvre que les formes de requêtes utilisées par src/portal.
const { randomUUID } = require('node:crypto');
const val = (v) => (v instanceof Date ? v.getTime() : v);
const cond = (x, c) => {
  if (c === null || typeof c !== 'object' || c instanceof Date) return val(x ?? null) === val(c);
  return Object.entries(c).every(([op, v]) => x !== null && x !== undefined && (op === 'lt' ? val(x) < val(v) : op === 'lte' ? val(x) <= val(v) : op === 'gt' ? val(x) > val(v) : op === 'gte' ? val(x) >= val(v) : (() => { throw new Error(`Opérateur ${op} non prévu`); })()));
};
const match = (r, w = {}) => Object.entries(w).every(([k, c]) => (k === 'OR' ? c.some((o) => match(r, o)) : cond(r[k], c)));

function fakePortal({ clients, published }) {
  const T = { clientAccess: [], clientAccessSession: [], plannedClosure: [], closure: [], portalLogo: [], phoneWallpaper: [] };
  const defs = { clientAccess: () => ({ enabled: true, passwordHash: null, totpSecretEnc: null, totpEnabled: false, totpStep: null, contactEmail: null, contactPhone: null, look: null, failedLogins: 0, lockedUntil: null, lastLoginAt: null, createdAt: new Date() }),
    clientAccessSession: () => ({ mfaPassed: false, createdAt: new Date(), lastSeenAt: new Date() }), plannedClosure: () => ({ startedAt: null, closureId: null, createdAt: new Date() }), portalLogo: () => ({}), phoneWallpaper: () => ({ createdAt: new Date() }), closure: () => ({ until: null, endedAt: null, startedAt: new Date() }) };
  const withRel = (t, r) => { if (!r) return null; const o = { ...r }; if (r.clientId) o.client = clients.find((c) => c.id === r.clientId); if (t === 'clientAccessSession') o.access = withRel('clientAccess', T.clientAccess.find((a) => a.id === r.accessId)); return o; };
  const apply = (r, d) => { for (const [k, v] of Object.entries(d)) if (v !== undefined) r[k] = v && typeof v === 'object' && 'increment' in v ? r[k] + v.increment : v && typeof v === 'object' && 'decrement' in v ? r[k] - v.decrement : v; return r; };
  const table = (t) => {
    const first = async ({ where }) => withRel(t, T[t].find((r) => match(r, where)));
    return {
      findUnique: first, findFirst: first, findUniqueOrThrow: async (q) => { const r = await first(q); if (!r) throw new Error('introuvable'); return r; },
      findMany: async ({ where, orderBy } = {}) => { const k = orderBy && Object.keys(orderBy)[0]; const l = T[t].filter((r) => match(r, where)).map((r) => withRel(t, r)); return k ? l.sort((a, b) => (val(a[k]) < val(b[k]) ? -1 : 1)) : l; },
      create: async ({ data }) => { const r = { id: randomUUID(), ...defs[t](), ...data }; T[t].push(r); return { ...r }; },
      createMany: async ({ data }) => { for (const d of data) T[t].push({ ...defs[t](), ...d }); return { count: data.length }; },
      update: async ({ where, data }) => ({ ...apply(T[t].find((r) => match(r, where)), data) }),
      updateMany: async ({ where, data }) => { const l = T[t].filter((r) => match(r, where)); l.forEach((r) => apply(r, data)); return { count: l.length }; },
      updateManyAndReturn: async ({ where, data }) => T[t].filter((r) => match(r, where)).map((r) => ({ ...apply(r, data) })),
      deleteMany: async ({ where } = {}) => { const n = T[t].length; T[t] = T[t].filter((r) => !match(r, where)); return { count: n - T[t].length }; },
      delete: async ({ where }) => { T[t] = T[t].filter((r) => !match(r, where)); },
    };
  };
  const db = { T, $transaction: async (ops) => (typeof ops === 'function' ? ops(db) : Promise.all(ops)), client: { findUnique: async ({ where }) => clients.find((c) => c.id === where.id) ?? null } };
  for (const t of Object.keys(T)) db[t] = table(t);
  // Messages vocaux et fermeture : mêmes signatures que ConfigService.
  const boxes = { 7: [], 8: [{ id: 'm1', folder: '1', from: '0241556677', at: new Date(Date.now() - 3600_000).toISOString(), duration: 24 }, { id: 'm2', folder: '1', from: 'M. Durand 0612345678', at: new Date(Date.now() - 90_000_000).toISOString(), duration: 61 }] };
  boxes[20] = boxes[8]; // messagerie générale du parcours navigateur
  const calls = [], weeks = {};
  const cfg = {
    calls, boxes,
    get: async (user, id) => { calls.push(['get', user.clientId, id]); const c = typeof published === 'function' ? published() : published; return { published: weeks[id] ? { ...c, hor: c.hor.map((h) => (h.id === c.plan.hor ? { ...h, days: weeks[id] } : h)) } : c }; },
    setWeek: async (user, id, week) => { calls.push(['week', user.name, id, week]); weeks[id] = week.map((d) => d.map(([a, b]) => [a / 60, b / 60])); },
    close: async (user, id, until, sound, ip) => {
      if (T.closure.some((c) => c.clientId === id && !c.endedAt)) throw new (require('@nestjs/common').ConflictException)('Le client est déjà fermé');
      calls.push(['close', user.name, id, until]);
      const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0);
      await db.closure.create({ data: { clientId: id, until: until === 'dem' ? d : new Date(until.slice(3)), untilLabel: until, actorName: user.name } });
    },
    reopen: async (user, id) => { calls.push(['reopen', user.name, id]); await db.closure.updateMany({ where: { clientId: id, endedAt: null }, data: { endedAt: new Date() } }); },
    vmMessages: async (_u, _id, vm) => { if (!boxes[vm]) throw new Error('Wazo : 404 sur /calld/1.0/voicemails'); return { name: `Boîte ${vm}`, messages: boxes[vm] }; },
    vmRecording: async (_u, _id, vm, folder, msg) => { calls.push(['play', vm, folder, msg]); return { type: 'audio/wav', body: Buffer.from('RIFF....WAVEfmt ') }; },
    vmDelete: async (_u, _id, vm, _f, msg) => { boxes[vm] = boxes[vm].filter((m) => m.id !== msg); },
  };
  return { db, cfg };
}
module.exports = { fakePortal };
