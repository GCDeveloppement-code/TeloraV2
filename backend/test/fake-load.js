// Charge du serveur : table LoadPoint en mémoire, mesures de l'hôte dans un dossier, historique inventé.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const GO = 1024 ** 3, DAY = 86_400_000;

const host = (o = {}) => ({
  vu: new Date().toISOString(),
  machine: { coeurs: 8, cpu: 21.4, attente: 0.6, vole: 0.4, mem: 9.8 * GO, memTotal: 24 * GO, swap: 0, swapTotal: 2 * GO, disque: 71 * GO, disqueTotal: 196 * GO, inodes: 6.1, suivi: 2140, suiviMax: 262144, rx: 7.2, tx: 7.9, jetes: 0, tues: 0, ...o.machine },
  wazo: o.wazo === null ? null : { canaux: 62, appels: 31, perte: 0.2, gigue: 6, mauvais: 0, trunks: 6, trunksOk: 6, fichiers: 420, fichiersMax: 8192, mem: 3.1 * GO, cpu: 0.62, relances: 0, udpPerdus: 0, arretes: [], ...o.wazo },
  telora: { mem: 0.6 * GO, cpu: 0.05, relances: 0, arretes: [], ...o.telora }, certificat: 61.2, sauvegarde: null, ...o.top,
});
function hostDir() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'charge-')); process.env.TELORA_CHARGE_DIR = d; return { d, set: (h) => fs.writeFileSync(path.join(d, 'etat.json'), JSON.stringify(h)), clear: () => fs.rmSync(path.join(d, 'etat.json'), { force: true }) }; }

// Journées de bureau : creux la nuit, deux pointes en journée, un parc qui grandit.
function history(days, now = Date.now(), { calls = 30, phones0 = 240, grow = 2, wcpu = 0.018 } = {}) {
  const out = []; const c = (v) => [v, 1, v * 1.15];
  for (let t = Math.floor((now - days * DAY) / 3_600_000) * 3_600_000; t < now - 600_000; t += t > now - 8 * DAY ? 600_000 : 3_600_000) {
    const d = new Date(t), h = d.getUTCHours() + d.getUTCMinutes() / 60 + 1, we = [0, 6].includes(d.getUTCDay()), age = (now - t) / DAY;
    const load = we ? 0.05 : Math.max(0.02, Math.exp(-((h - 10.8) ** 2) / 4) + 0.9 * Math.exp(-((h - 15.6) ** 2) / 4)), noise = 1 + 0.08 * Math.sin(t / 7e5);
    const n = calls * load * noise * (1 - age / 300), cores = 0.2 + n * wcpu;
    out.push({ at: new Date(t), data: { calls: c(n), phones: c(phones0 - age * grow), cpu: c(9 + (cores / 8) * 100), wcpu: c(cores), fd: c(80 + n * 11.5), files: c(((80 + n * 11.5) / 8192) * 100), mem: c(39 - age * 0.02), wmem: c(3), net: c(0.4 + n * 0.18), disk: c(36.2 - age * 0.09), conn: c(900 + n * 4), loss: c(0.2), jitter: c(5 + load), ams: c(60 + 40 * load), dbmb: c(52 - age * 0.05) } });
  }
  return out;
}
function loadDb(rows = []) {
  const m = new Map(rows.map((r) => [+r.at, r]));
  const hit = (w, k) => !w?.at || ((w.at.lt === undefined || k < +w.at.lt) && (w.at.gte === undefined || k >= +w.at.gte));
  return {
    m, $queryRaw: async () => [{ mb: 52.4, conn: 6, slow: 0 }], $transaction: async (l) => Promise.all(l),
    loadPoint: {
      findUnique: async ({ where }) => m.get(+where.at) ?? null,
      upsert: async ({ where, create, update }) => { m.set(+where.at, { ...(m.get(+where.at) ?? create), ...update }); },
      create: async ({ data }) => { m.set(+data.at, data); },
      deleteMany: async ({ where }) => { for (const k of [...m.keys()]) if (hit(where, k)) m.delete(k); },
      findMany: async ({ where } = {}) => [...m.values()].filter((r) => hit(where, +r.at)).sort((a, b) => a.at - b.at),
    },
  };
}
const loadWazo = (n = 251) => ({ n, get: async () => ({ options: { rtpstart: '10000', rtpend: '20000' } }), async endpointStates() { return new Map(Array.from({ length: this.n + 9 }, (_, i) => [`l${i}`, i < this.n ? (i % 8 ? 'Not in use' : 'In use') : 'Unavailable'])); } });
module.exports = { host, hostDir, history, loadDb, loadWazo };
