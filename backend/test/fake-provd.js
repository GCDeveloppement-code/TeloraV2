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
  const syncs = []; let n = 0;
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
      if (p === '/confd/1.1/devices' && method === 'GET') { const s = new URLSearchParams(qs).get('search'); return { items: devices.filter((d) => (!s || d.mac === s) && (!tenant || d.tenant === tenant)) }; }
      if (p === '/confd/1.1/devices' && method === 'POST') { const d = { id: String(++n).padStart(32, 'd'), template_id: 'defaultconfigdevice', ...body, tenant }; devices.push(d); return d; }
      if ((m = p.match(/^\/confd\/1\.1\/devices\/(\w+)\/synchronize$/))) { mine(m[1]); syncs.push(m[1]); return; }
      if ((m = p.match(/^\/confd\/1\.1\/devices\/(\w+)$/))) { const d = mine(m[1]); if (method === 'PUT') { if (body.template_id && !configs[body.template_id]) throw new Error('400 template inconnu'); Object.assign(d, body); return; } return d; }
      if ((m = p.match(/^\/confd\/1\.1\/lines\/(\d+)$/))) { const l = lines.find((x) => x.id === Number(m[1]) && x.tenant === tenant); if (!l) throw nf(); return l; }
      if ((m = p.match(/^\/confd\/1\.1\/lines\/(\d+)\/devices\/(\w+)$/))) { lines.find((x) => x.id === Number(m[1])).device_id = m[2]; return; }
      throw new Error(`Faux confd : ${method} ${path}`);
    },
    get(p, t) { return this.call('GET', p, { tenant: t }); },
    post(p, b, t) { return this.call('POST', p, { tenant: t, body: b }); },
    put(p, b, t) { return this.call('PUT', p, { tenant: t, body: b }); },
    async provd(method, path, body, tenant) {
      let m;
      if (path === '/configure/provisioning_key') { if (method === 'PUT') { keys[tenant] = body.param.value; return; } return { param: { value: keys[tenant] ?? null } }; }
      if (path === '/configure/http_auth_strategy') return { param: { value: strategy.value } };
      if ((m = path.match(/^\/dev_mgr\/devices\/(\w+)$/))) { if (!provdDevices[m[1]]) throw nf(); return { device: provdDevices[m[1]] }; }
      if (path === '/cfg_mgr/configs' && method === 'POST') { configs[body.config.id] = body.config; return { id: body.config.id }; }
      if ((m = path.match(/^\/cfg_mgr\/configs\/(.+)$/))) { if (method === 'PUT') { configs[m[1]] = body.config; return; } if (!configs[m[1]]) throw nf(); return { config: configs[m[1]] }; }
      throw new Error(`Faux provd : ${method} ${path}`);
    },
  };
  return { wazo, devices, unalloc, lines, configs, syncs, keys, strategy, notifies, provdDevices, templates, templatePuts };
}
module.exports = { createProvd };
