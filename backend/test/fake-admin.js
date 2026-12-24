// Page Admin : table Setting, journal et sections générales de Wazo en mémoire, pour les
// tests unitaires et le parcours e2e de la CI. Réponses copiées des schémas de wazo-confd.
const fs = require('node:fs');
const path = require('node:path');
const { BadGatewayException } = require('@nestjs/common');

function fakeAdminDb({ clients = [], audit = [] } = {}) {
  const settings = new Map();
  const db = {
    settings,
    setting: {
      findMany: async () => [...settings.values()],
      findUnique: async ({ where }) => settings.get(where.key) ?? null,
      upsert: async ({ where, create, update }) => { const cur = settings.get(where.key); const r = { updatedAt: new Date(), ...(cur ? { ...cur, ...update } : create) }; r.value = JSON.parse(JSON.stringify(r.value)); settings.set(where.key, r); return r; },
      deleteMany: async ({ where }) => ({ count: settings.delete(where.key) ? 1 : 0 }),
    },
    client: { findMany: async () => clients, count: async () => clients.length },
    user: { count: async () => 3 },
    auditLog: { findFirst: async () => audit.find((a) => a.actorName.startsWith('Synapse')) ?? null },
    $queryRaw: async () => [{ v: '16.4', size: 52428800n }],
    $transaction: async (ops) => Promise.all(ops),
  };
  return db;
}

const FEATURES = [['*8', 'pickup', '_*8.', false], ['*10', 'phonestatus', '*10'], ['*11', 'paging', '_*11.'], ['*20', 'fwdundoall', '*20'], ['*21', 'fwdunc', '_*21.'], ['*22', 'fwdrna', '_*22.'], ['*23', 'fwdbusy', '_*23.'], ['*25', 'enablednd', '*25'], ['*26', 'callrecord', '*26', false], ['*27', 'incallfilter', '*27'], ['*90', 'enablevm', '*90'], ['*98', 'vmusermsg', '*98']];
function fakeWazoGlobal(opt = {}) {
  const calls = [];
  const features = FEATURES.map(([, feature, exten, enabled = true], i) => ({ uuid: `0000000${(i + 1).toString(16)}-aaaa-4aaa-8aaa-000000000000`, feature, exten, enabled }));
  const sections = {
    'features/general': { atxfernoanswertimeout: '15', transferdigittimeout: '5', pickupexten: '*8', featuredigittimeout: '1500', atxferdropcall: 'no', atxferloopdelay: '10', atxfercallbackretries: '2' },
    'features/featuremap': { blindxfer: '*1', disconnect: '*0', atxfer: '*2' },
    'rtp/general': { rtpstart: '10000', rtpend: '20000', stunaddr_reresolve_ttl_0: 'yes' },
    'voicemail/general': { maxmsg: '100', maxsecs: '0', mailcmd: '/usr/sbin/sendmail -t', externpass: '/usr/share/asterisk/bin/change-pass-vm', serveremail: 'wazo', emailsubject: 'Messagerie Wazo', dialout: null, attach: 'yes' },
    'queues/general': {}, 'confbridge/wazo_default_bridge': {}, 'confbridge/wazo_default_user': { dsp_drop_silence: 'yes', talk_detection_events: 'yes' },
    'pjsip/global': { user_agent: 'Wazo PBX', endpoint_identifier_order: 'auth_username,username,ip' }, 'pjsip/system': {},
  };
  const wazo = {
    get: async (path, tenant) => {
      calls.push(['GET', path, tenant ?? null]);
      if (path === '/confd/1.1/extensions/features') return { total: features.length, items: features.map((f) => ({ ...f })) };
      if (path === '/confd/1.1/infos') return { uuid: 'x', wazo_version: opt.version ?? '25.17' };
      if (path === '/confd/1.1/asterisk/pjsip/doc') return { global: { user_agent: {}, max_forwards: {}, debug: {} }, system: { timer_t1: {} } };
      const m = path.match(/^\/confd\/1\.1\/asterisk\/(.+)$/); if (m && sections[m[1]]) return { options: { ...sections[m[1]] } };
      throw new Error('route inattendue GET ' + path);
    },
    put: async (path, body, tenant) => {
      calls.push(['PUT', path, tenant ?? null, body]);
      let m;
      if ((m = path.match(/^\/confd\/1\.1\/extensions\/features\/(.+)$/))) { const f = features.find((x) => x.uuid === m[1]); if (!f) throw new BadGatewayException('404'); Object.assign(f, body); return; }
      // Remplacement complet de la section ; une valeur nulle est refusée (champ texte obligatoire).
      if ((m = path.match(/^\/confd\/1\.1\/asterisk\/(.+)$/)) && sections[m[1]]) { if (Object.values(body.options).some((v) => typeof v !== 'string')) throw new BadGatewayException('Input Error - options'); sections[m[1]] = { ...body.options }; return; }
      throw new Error('route inattendue PUT ' + path);
    },
  };
  return { wazo, calls, features, sections };
}
// Vraies notes de version de Wazo (dépôt wazo-platform.org, 21/12/2026), copiées dans wazo-notes/.
const noteFile = async (url) => { const f = path.join(__dirname, 'wazo-notes', path.basename(url)); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; };
const fakeReleases = () => require('../dist/settings/wazo-releases.js').readReleases(noteFile, new Date('2026-12-23T10:00:00Z'));
module.exports = { fakeAdminDb, fakeWazoGlobal, fakeReleases, noteFile };
