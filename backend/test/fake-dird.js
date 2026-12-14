// Faux wazo-dird (annuaires) pour les tests et la CI : phonebooks, contacts,
// import CSV, sources et profil « default », cloisonnés par tenant.
const { randomUUID } = require('node:crypto');
function createDird() {
  const books = []; const contacts = {}; const sources = []; const profiles = {};
  const prof = (t) => (profiles[t] ??= { uuid: `prof-${t}`, name: 'default', display: { uuid: 'disp' }, services: { lookup: { sources: [{ uuid: 'wazo-src' }] }, reverse: { sources: [{ uuid: 'wazo-src' }] }, favorites: { sources: [] } } });
  const nf = () => Object.assign(new Error('404'), { status: 404 });
  const wazo = {
    calls: [],
    async call(method, path, { tenant, body } = {}) {
      this.calls.push(`${method} ${path}`);
      const [p, qs] = path.split('?'); const q = new URLSearchParams(qs ?? ''); let m;
      const bookOf = (u) => { const b = books.find((x) => x.uuid === u && x.tenant === tenant); if (!b) throw nf(); return b; };
      if (p === '/confd/1.1/users') return { total: 5, items: [] };
      if (p === '/dird/0.1/phonebooks') {
        if (method === 'GET') return { items: books.filter((b) => b.tenant === tenant), total: 0 };
        const b = { uuid: randomUUID(), name: body.name, description: body.description, tenant }; books.push(b); contacts[b.uuid] = []; return b;
      }
      if ((m = p.match(/^\/dird\/0\.1\/phonebooks\/([\w-]+)$/))) {
        const b = bookOf(m[1]);
        if (method === 'GET') return b;
        if (method === 'PUT') return Object.assign(b, body);
        if (method === 'DELETE') { books.splice(books.indexOf(b), 1); return; }
      }
      if ((m = p.match(/^\/dird\/0\.1\/phonebooks\/([\w-]+)\/contacts$/))) {
        bookOf(m[1]); const all = contacts[m[1]];
        if (method === 'POST') { const c = { id: randomUUID(), ...body }; all.push(c); return c; }
        if (q.get('order') && !['firstname', 'lastname', 'name'].includes(q.get('order'))) throw Object.assign(new Error(`Wazo a refusé la demande (400 sur GET ${p})`), { status: 400 });
        const s = (q.get('search') ?? '').toLowerCase();
        const f = all.filter((c) => !s || Object.values(c).join(' ').toLowerCase().includes(s)).sort((a, b) => a.display_name.localeCompare(b.display_name));
        const off = Number(q.get('offset') ?? 0), lim = Number(q.get('limit') ?? 100);
        return { items: f.slice(off, off + lim), total: all.length, filtered: f.length };
      }
      if ((m = p.match(/^\/dird\/0\.1\/phonebooks\/([\w-]+)\/contacts\/([\w-]+)$/))) {
        bookOf(m[1]); const all = contacts[m[1]]; const i = all.findIndex((c) => c.id === m[2]); if (i < 0) throw nf();
        if (method === 'GET') return all[i];
        if (method === 'PUT') { all[i] = { id: m[2], ...body }; return all[i]; }
        if (method === 'DELETE') { all.splice(i, 1); return; }
      }
      if (p === '/dird/0.1/backends/phonebook/sources') {
        if (method === 'GET') return { items: sources.filter((s) => s.tenant === tenant) };
        const s = { uuid: randomUUID(), ...body, tenant }; sources.push(s); return s;
      }
      if ((m = p.match(/^\/dird\/0\.1\/backends\/phonebook\/sources\/([\w-]+)$/)) && method === 'DELETE') { sources.splice(sources.findIndex((s) => s.uuid === m[1]), 1); return; }
      if (p === '/dird/0.1/profiles') return { items: [prof(tenant)] };
      if ((m = p.match(/^\/dird\/0\.1\/profiles\/(.+)$/)) && method === 'PUT') { Object.assign(prof(tenant), body); return; }
      throw new Error(`Faux dird : ${method} ${path} non prévu`);
    },
    get(p, t) { return this.call('GET', p, { tenant: t }); },
    post(p, b, t) { return this.call('POST', p, { tenant: t, body: b }); },
    put(p, b, t) { return this.call('PUT', p, { tenant: t, body: b }); },
    del(p, t) { return this.call('DELETE', p, { tenant: t }); },
    async raw(method, path, body, tenant) {
      const m = path.match(/phonebooks\/([\w-]+)\/contacts\/import/); const b = books.find((x) => x.uuid === m[1] && x.tenant === tenant); if (!b) throw nf();
      const [h, ...rows] = body.toString('utf8').split('\n'); const cols = h.split(',');
      const parse = (line) => { const out = []; let cur = '', q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
      const created = rows.filter(Boolean).map((r) => { const v = parse(r); const c = { id: randomUUID() }; cols.forEach((k, i) => (c[k] = v[i])); contacts[b.uuid].push(c); return c; });
      return { created, failed: [] };
    },
  };
  return { wazo, books, contacts, sources, profiles, prof };
}
module.exports = { createDird };
