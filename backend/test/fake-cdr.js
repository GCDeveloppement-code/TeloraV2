// Faux journal d'appels de Wazo : cent quatre-vingt-dix jours d'appels plausibles, toujours les mêmes
// pour un jour donné, avec les filtres et les pages de GET /call-logd/1.0/cdr.
const DAY = 86400_000;
const rnd = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const uuid = (i) => `0000000${i}-aaaa-4aaa-8aaa-00000000000${i}`;
const STAFF = [[1, 'Accueil', '101'], [2, 'Dr Lefèvre', '102'], [3, 'Dr Morin', '103'], [4, 'Dr Caillaud', '104'], [5, 'Secrétariat', '105']];
const NUMS = ['0241873012', '0241873012', '0241873012', '0241873012', '0241873021', '0241873013'];
// Appels reçus par heure, de 8 h à 18 h : pointe du matin, creux du midi.
const SHAPE = { 8: 5, 9: 12, 10: 14, 11: 10, 12: 3, 13: 3, 14: 9, 15: 8, 16: 9, 17: 7, 18: 2 };
const tel = (n) => (n % 3 ? '02' : '06') + String(10000000 + ((n * 7919077) % 89999999));

function history(now = Date.now()) {
  const out = []; let id = 90000;
  const d0 = new Date(now); d0.setHours(0, 0, 0, 0);
  for (let i = 190; i >= 0; i--) {
    const d = new Date(d0); d.setDate(d.getDate() - i);
    const wd = d.getDay(), r = rnd(Math.floor(d.getTime() / DAY) * 77 + 5);
    const load = wd === 0 ? 0 : wd === 6 ? 0.25 : wd === 1 ? 1.35 : 1;
    for (const [h, n] of Object.entries(SHAPE)) for (let k = 0; k < Math.round(n * load * (0.7 + r() * 0.6)); k++) {
      const at = d.getTime() + h * 3600_000 + Math.floor(r() * 3600) * 1000; if (at > now - 60_000) { r(); continue; }
      const outb = r() < 0.32, who = STAFF[Math.floor(r() * 5)], n = tel(Math.floor(r() * 400)), p = r();
      const busy = (h == 9 || h == 10) && wd === 1 ? 0.2 : 0, kind = outb ? (p < 0.85 ? 'ok' : 'no') : p < 0.82 - busy ? 'ok' : p < 0.92 - busy / 2 ? 'vm' : 'no';
      const ring = 4 + Math.floor(r() * 34), talk = kind === 'ok' ? 25 + Math.floor(r() * r() * 900) : kind === 'vm' ? 20 : 0;
      const start = new Date(at).toISOString(), answer = kind === 'no' ? null : new Date(at + ring * 1000).toISOString(), end = new Date(at + (ring + talk) * 1000).toISOString();
      const did = NUMS[Math.floor(r() * NUMS.length)];
      out.push({ id: ++id, conversation_id: `c${id}`, start, answer, end, duration: talk, answered: kind !== 'no', call_status: kind === 'ok' ? 'answered' : kind === 'vm' ? 'voicemail' : 'unknown', call_direction: outb ? 'outbound' : 'inbound', recordings: [],
        source_extension: outb ? who[2] : n, source_name: outb ? who[1] : '', source_user_uuid: outb ? uuid(who[0]) : null, requested_extension: outb ? n : did,
        destination_extension: outb ? n : who[2], destination_name: outb ? '' : who[1], destination_user_uuid: outb ? null : uuid(who[0]), destination_details: { type: kind === 'vm' ? 'voicemail' : 'user' } });
    }
  }
  return out;
}
// Les filtres et les pages de Wazo, appliqués à une liste d'appels.
function serve(cdr, path) {
  const q = new URLSearchParams(path.split('?')[1] ?? ''), t = (k) => (q.get(k) ? Date.parse(q.get(k)) : null), from = t('from'), until = t('until'), dir = q.get('call_direction'), o = Number(q.get('offset') ?? 0);
  const l = cdr.filter((c) => (!dir || c.call_direction === dir) && (from === null || Date.parse(c.start) >= from) && (until === null || Date.parse(c.start) < until)).sort((a, b) => (q.get('direction') === 'asc' ? 1 : -1) * (Date.parse(a.start) - Date.parse(b.start)));
  return { items: l.slice(o, o + Number(q.get('limit') ?? 1000)), total: cdr.length, filtered: l.length };
}
const QUEUE = { queue_id: 1, queue_name: 'rdv', received: 214, answered: 181, abandoned: 21, not_answered: 7, saturated: 2, blocked: 3, closed: 0, average_waiting_time: 38, answered_rate: 84.6, quality_of_service: 61 };
function fakeCdr() { const l = history(); return (path) => (path.startsWith('/call-logd/1.0/queues/statistics') ? { items: [QUEUE], total: 1 } : serve(l, path)); }
module.exports = { history, serve, fakeCdr, QUEUE };
