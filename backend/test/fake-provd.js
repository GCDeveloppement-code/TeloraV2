// Faux confd (postes) et wazo-provd pour les tests et la CI : postes par tenant,
// lignes, configurations provd, synchronisation.
function createProvd() {
  const devices = [
    { id: 'a'.repeat(32), mac: '80:5e:c0:55:08:0d', vendor: 'Yealink', model: 'T46S', plugin: 'wazo-yealink-v86', template_id: 'defaultconfigdevice', tenant: 'T1', status: 'configured' },
    { id: 'b'.repeat(32), mac: '00:15:65:00:00:01', vendor: 'Yealink', model: 'T31P', template_id: 'defaultconfigdevice', tenant: 'T2', status: 'configured' },
  ];
  const unalloc = [{ id: 'c'.repeat(32), mac: '24:9a:d8:00:00:02', vendor: 'Yealink', model: 'T54W', template_id: 'defaultconfigdevice' }];
  const lines = [{ id: 10, tenant: 'T1', device_id: 'a'.repeat(32), extensions: [{ exten: '120' }], users: [{ firstname: 'Accueil', lastname: '' }] }, { id: 11, tenant: 'T1', device_id: null, extensions: [{ exten: '121' }], users: [{ firstname: 'Dr', lastname: 'Morin' }] }];
  const configs = { defaultconfigdevice: { id: 'defaultconfigdevice', raw_config: { admin_username: 'admin', admin_password: 'CommunCommun1234' } } };
  const syncs = [], deleted = [], failAssoc = new Set(); let n = 0;
  const keys = {}; const strategy = { value: 'url_key' }; const notifies = [];
  const provdDevices = { ['a'.repeat(32)]: { id: 'a'.repeat(32), ip: '23.90.242.164', remote_state_sip_username: 'ap2Bq74Mk6' } };
  const contacts = [
    // Forme réelle renvoyée par wazo-amid (relevée sur le serveur de démo).
    { Response: 'Success', EventList: 'start' },
    { Event: 'ContactList', ObjectType: 'contact', ObjectName: 'ap2Bq74Mk6;@0eae6c6eb1', Endpoint: 'ap2Bq74Mk6', ViaAddr: '192.168.1.68', Uri: 'sip:ap2Bq74Mk6@23.90.242.164:5060;x-ast-orig-host=192.168.1.68:5060' },
    { Event: 'ContactList', ObjectType: 'contact', ObjectName: 'ap2Bq74Mk6;@1f2e3d4c5b', Endpoint: 'ap2Bq74Mk6', ViaAddr: '192.168.1.70', Uri: 'sip:ap2Bq74Mk6@23.90.242.164:61022;x-ast-orig-host=192.168.1.70:5060' },
    { Event: 'ContactList', ObjectType: 'contact', ObjectName: 'ap2Bq74Mk6;@9a8b7c6d5e', Endpoint: 'ap2Bq74Mk6', Uri: 'sip:ap2Bq74Mk6@81.0.0.9:5060' },
    { Event: 'ContactList', ObjectType: 'contact', ObjectName: 'mtnuqzxq;@b5b78790de', Endpoint: 'mtnuqzxq', Uri: 'sip:mtnuqzxq@23.90.242.164:5070' },
    { Event: 'ContactListComplete' },
  ];
  const templates = { T1: { uuid: 'g1', label: 'global', endpoint_section_options: [['language', 'fr_FR'], ['rewrite_contact', 'no']] }, T2: { uuid: 'g2', label: 'global', endpoint_section_options: [['rewrite_contact', 'yes'], ['force_rport', 'yes'], ['rtp_symmetric', 'yes'], ['direct_media', 'no']] } };
  const templatePuts = [];
  const nf = () => Object.assign(new Error('404'), { status: 404, getStatus: () => 404 });
  const wazo = {
    async call(method, path, { tenant, body } = {}) {
      const [p, qs] = path.split('?'); let m;
      const mine = (id) => { const d = devices.find((x) => x.id === id && x.tenant === tenant); if (!d) throw nf(); return d; };
      if (p === '/amid/1.0/action/PJSIPShowContacts') return contacts;
      if (p === '/amid/1.0/action/PJSIPNotify') { notifies.push(body); return [{ Response: 'Success' }]; }
      if (p === '/confd/1.1/endpoints/sip/templates') return { items: templates[tenant] ? [templates[tenant]] : [] };
      if ((m = p.match(/^\/confd\/1\.1\/endpoints\/sip\/templates\/(\w+)$/))) { templatePuts.push(body); templates[tenant] = body; return; }
      if (p === '/confd/1.1/provisioning/networking') return { provision_host: '51.210.247.63', provision_http_port: 8667, provision_http_base_url: '' };
      if (p === '/confd/1.1/devices/unallocated') return { items: unalloc };
      if ((m = p.match(/^\/confd\/1\.1\/devices\/unallocated\/(\w+)$/))) { const i = unalloc.findIndex((d) => d.id === m[1]); devices.push({ ...unalloc.splice(i, 1)[0], tenant }); return; }
      if (p === '/confd/1.1/devices' && method === 'GET') { const q = new URLSearchParams(qs); const s = q.get('search'); return { items: devices.filter((d) => (!s || d.mac === s) && (!tenant || d.tenant === tenant || q.get('recurse') === 'true')) }; }
      if (p === '/confd/1.1/lines' && method === 'GET') return { items: lines.filter((l) => l.tenant === tenant) };
      if ((m = p.match(/^\/confd\/1\.1\/devices\/(\w+)\/lines$/))) { mine(m[1]); return { items: lines.filter((l) => l.device_id === m[1]).map((l) => ({ line_id: l.id, device_id: m[1] })), total: 0 }; }
      if (p === '/confd/1.1/devices' && method === 'POST') { const d = { id: String(++n).padStart(32, 'd'), template_id: 'defaultconfigdevice', ...body, tenant }; devices.push(d); return d; }
      if ((m = p.match(/^\/confd\/1\.1\/devices\/(\w+)\/synchronize$/))) { mine(m[1]); syncs.push(m[1]); return; }
      if ((m = p.match(/^\/confd\/1\.1\/devices\/(\w+)$/)) && method === 'DELETE') {
        const d = mine(m[1]); if (lines.some((l) => l.device_id === d.id)) throw new Error('400 Resource Error - Device is associated with a Line');
        devices.splice(devices.indexOf(d), 1); deleted.push(d.id); return;
      }
      if ((m = p.match(/^\/confd\/1\.1\/devices\/(\w+)$/))) { const d = mine(m[1]); if (method === 'PUT') { if (body.template_id && !configs[body.template_id]) throw new Error('400 template inconnu'); Object.assign(d, body); return; } return d; }
      if ((m = p.match(/^\/confd\/1\.1\/lines\/(\d+)$/))) { const l = lines.find((x) => x.id === Number(m[1]) && x.tenant === tenant); if (!l) throw nf(); if (method === 'PUT') { Object.assign(l, body); return; } return l; }
      if ((m = p.match(/^\/confd\/1\.1\/lines\/(\d+)\/devices\/(\w+)$/))) {
        const l = lines.find((x) => x.id === Number(m[1]) && x.tenant === tenant); if (!l) throw nf(); const d = mine(m[2]);
        if (method === 'DELETE') { if (l.device_id === d.id) { l.device_id = null; if (!lines.some((x) => x.device_id === d.id)) Object.assign(d, { template_id: null, status: 'autoprov' }); } return; }
        if (failAssoc.has(l.id)) { failAssoc.delete(l.id); throw new Error('400 refus simulé'); }
        if (l.device_id && l.device_id !== d.id) throw new Error('400 Resource Error - Line is associated with a Device');
        l.device_id = d.id; d.status = 'configured'; return;
      }
      throw new Error(`Faux confd : ${method} ${path}`);
    },
    get(p, t) { return this.call('GET', p, { tenant: t }); },
    post(p, b, t) { return this.call('POST', p, { tenant: t, body: b }); },
    put(p, b, t) { return this.call('PUT', p, { tenant: t, body: b }); },
    del(p, t) { return this.call('DELETE', p, { tenant: t }); },
    async provd(method, path, body, tenant) {
      let m;
      if (path === '/configure/provisioning_key') { if (method === 'PUT') { keys[tenant] = body.param.value; return; } return { param: { value: keys[tenant] ?? null } }; }
      if (path === '/dev_mgr/reconfigure' && method === 'POST') return;
      if (path === '/configure/http_auth_strategy') return { param: { value: strategy.value } };
      if ((m = path.match(/^\/dev_mgr\/devices\/(\w+)$/))) { if (!provdDevices[m[1]]) throw nf(); return { device: provdDevices[m[1]] }; }
      if (path === '/cfg_mgr/configs' && method === 'POST') { configs[body.config.id] = body.config; return { id: body.config.id }; }
      if ((m = path.match(/^\/cfg_mgr\/configs\/(.+)$/))) { if (method === 'DELETE') { if (!configs[m[1]]) throw nf(); delete configs[m[1]]; return; } if (method === 'PUT') { configs[m[1]] = body.config; return; } if (!configs[m[1]]) throw nf(); return { config: configs[m[1]] }; }
      throw new Error(`Faux provd : ${method} ${path}`);
    },
  };
  return { wazo, devices, unalloc, lines, configs, syncs, deleted, failAssoc, keys, strategy, notifies, provdDevices, templates, templatePuts };
}
module.exports = { createProvd };
