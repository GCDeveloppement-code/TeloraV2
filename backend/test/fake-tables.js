// Petite base en mémoire au format Prisma : de quoi faire tourner les vrais services.
// Les dates montent toujours, et le JSON revient avec ses clés dans l'ordre de jsonb.
const jsonb = (x) => (Array.isArray(x) ? x.map(jsonb) : x && typeof x === 'object' && !(x instanceof Date)
  ? Object.fromEntries(Object.keys(x).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map((k) => [k, jsonb(x[k])])) : x);
function fakeTables(names) {
  let n = 0;
  const now = () => new Date(Date.UTC(2026, 11, 1) + ++n * 1000);
  const val = (v) => (v && ['DbNull', 'JsonNull'].includes(v.constructor?.name) ? null : v && typeof v === 'object' && !(v instanceof Date) ? jsonb(JSON.parse(JSON.stringify(v))) : v);
  const row = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, val(v)]));
  const ok = (r, w = {}) => Object.entries(w).every(([k, c]) => {
    const v = r[k] ?? null;
    if (c === undefined) return true;
    if (!c || typeof c !== 'object' || c instanceof Date) return v === c;
    if (['DbNull'].includes(c.not?.constructor?.name)) return v !== null;
    if ('not' in c) return v !== c.not;
    if ('in' in c) return c.in.includes(v);
    if ('lt' in c) return v < c.lt;
    return true;
  });
  const db = { rows: {} };
  for (const t of names) {
    const R = (db.rows[t] = []);
    const out = (r) => (r ? { ...r } : null);
    const sort = (l, o) => { const [k, d] = Object.entries(o ?? {})[0] ?? []; return k ? [...l].sort((a, b) => (a[k] < b[k] ? -1 : 1) * (d === 'desc' ? -1 : 1)) : l; };
    const add = (data) => { const r = { id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, createdAt: now(), at: now(), updatedAt: now(), ...row(data) }; R.push(r); return r; };
    db[t] = {
      findUnique: async ({ where }) => out(R.find((r) => ok(r, where))), findFirst: async ({ where, orderBy } = {}) => out(sort(R.filter((r) => ok(r, where)), orderBy)[0]),
      findMany: async ({ where, orderBy, take } = {}) => sort(R.filter((r) => ok(r, where)), orderBy).slice(0, take ?? 1e9).map(out),
      create: async ({ data }) => out(add(data)),
      update: async ({ where, data }) => out(Object.assign(R.find((r) => ok(r, where)), { updatedAt: now() }, row(data))),
      upsert: async ({ where, create, update }) => { const r = R.find((x) => ok(x, where)); return out(r ? Object.assign(r, { updatedAt: now() }, row(update)) : add(create)); },
      deleteMany: async ({ where } = {}) => { const l = R.filter((r) => ok(r, where)); for (const r of l) R.splice(R.indexOf(r), 1); return { count: l.length }; },
      groupBy: async ({ by: [k], where }) => { const g = new Map(); for (const r of R.filter((x) => ok(x, where))) g.set(r[k], g.has(r[k]) && g.get(r[k]) > r.at ? g.get(r[k]) : r.at); return [...g].map(([v, at]) => ({ [k]: v, _max: { at } })); },
    };
  }
  return db;
}
module.exports = { fakeTables };
