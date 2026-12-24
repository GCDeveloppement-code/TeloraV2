// Sons d'un faux Wazo : mêmes règles que wazo-confd (plugins sound et moh), dont le refus
// d'une musique d'attente qui n'est pas un WAV mono 8 ou 16 kHz de 16 bits au plus.
const T = 'T-sons';
function createSounds({ tenant = T } = {}) {
  const moh = new Map(), cats = new Map(), calls = []; let n = 0; const st = { refuse: null };
  const err = (status, message) => Object.assign(new Error(message), { getStatus: () => status });
  const split = (f) => { const m = /^(.+)\.(\w+)$/.exec(f); return m ? [m[1], m[2]] : [f, '']; };
  const files = (cat) => { const o = new Map(); for (const f of [...cats.get(cat).keys()].sort((a, b) => a.length - b.length)) { const [lang, base] = f.includes('/') ? f.split('/') : [null, f], [name, ext] = split(base); if (!o.has(name)) o.set(name, { name, formats: [] }); o.get(name).formats.push({ format: ext === 'wav' ? 'slin' : ext || null, language: lang, path: `/var/lib/wazo/sounds/tenants/${tenant}/${cat}/${lang ? `${lang}/` : ''}${name}` }); } return [...o.values()]; };
  const mohOut = (m) => ({ uuid: m.uuid, name: `moh-x-${m.uuid}`, label: m.label, mode: 'files', files: [...m.files.keys()].sort().map((name) => ({ name })) });
  async function h(method, url, t, body) {
    calls.push(`${method} ${url}`);
    if (t !== tenant) throw err(404, 'autre client');
    const u = new URL(`http://x${url}`), p = u.pathname.replace('/confd/1.1/', '').split('/').map(decodeURIComponent), q = u.searchParams;
    if (st.refuse && method === 'PUT') throw err(502, st.refuse);
    if (p[0] === 'moh') {
      if (p.length === 1) { if (method === 'GET') return { items: [...moh.values()].map(mohOut) }; const m = { uuid: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, label: body.label, files: new Map() }; moh.set(m.uuid, m); return mohOut(m); }
      const m = moh.get(p[1]); if (!m) throw err(404, 'MOH introuvable');
      if (p.length === 2) { if (method === 'DELETE') { moh.delete(p[1]); return; } return mohOut(m); }
      if (method === 'PUT') { const b = body; if (b.toString('latin1', 0, 4) !== 'RIFF' || b.readUInt16LE(22) > 1 || ![8000, 16000].includes(b.readUInt32LE(24)) || b.readUInt16LE(34) > 16) throw err(502, 'Audio file should be mono'); m.files.set(p[3], b); return; }
      if (!m.files.has(p[3])) throw err(404, 'fichier introuvable');
      if (method === 'DELETE') { m.files.delete(p[3]); return; } return m.files.get(p[3]);
    }
    if (p.length === 1) { if (method === 'GET') return { items: [...[...cats.keys()].map((name) => ({ name, files: files(name) })), { name: 'system', files: [] }] }; if (cats.has(body.name)) throw err(400, 'existe'); cats.set(body.name, new Map()); return { name: body.name }; }
    const c = cats.get(p[1]); if (!c) throw err(404, 'catégorie introuvable');
    if (p.length === 2) return { name: p[1], files: files(p[1]) };
    const lang = q.get('language');
    if (method === 'PUT') { c.set(`${lang ? `${lang}/` : ''}${p[3]}`, body); return; }
    const fmt = q.get('format'), hit = [...c.keys()].sort((a, b) => a.length - b.length).filter((f) => { const [l, b] = f.includes('/') ? f.split('/') : [null, f], [name, ext] = split(b); return name === p[3] && (!lang || l === lang) && (!fmt || ext === (fmt === 'slin' ? 'wav' : fmt)); });
    if (!hit.length) throw err(404, 'fichier introuvable');
    if (method === 'DELETE') { hit.forEach((f) => c.delete(f)); return; } return c.get(hit[0]);
  }
  const wazo = { call: (m, p, o = {}) => h(m, p, o.tenant, o.body), get: (p, t) => h('GET', p, t), post: (p, b, t) => h('POST', p, t, b), raw: (m, p, b, t) => h(m, p, t, b), download: async (p, t) => ({ type: 'application/octet-stream', body: await h('GET', p, t) }) };
  // Comme readConfig : la liste montrée à l'écran.
  const list = () => [...[...moh.values()].map((m) => ({ id: `m:${m.uuid}`, name: m.label, kind: 'moh', dur: `${m.files.size} fichier${m.files.size > 1 ? 's' : ''}` })), ...[...cats.keys()].flatMap((c) => files(c).map((f) => ({ id: `s:${c}/${f.name}`, name: f.name.replace(/[-_]/g, ' '), kind: 'ann', dur: '' })))];
  return { wazo, moh, cats, calls, st, list, tenant };
}
module.exports = { createSounds };
