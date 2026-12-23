#!/usr/bin/env python3
"""Donne à Wazo sa nouvelle adresse publique, après un changement de serveur.

A lancer en root sur l'hôte (rejouable sans risque) :
    sudo python3 deploy/wazo-adresse.py <ancienne adresse> <nouvelle adresse>
    sudo python3 deploy/wazo-adresse.py --resync     resynchronise tous les postes

Change les quatre réglages de docs/migration.md (transport SIP, registrar,
provisioning, annuaire), puis remplace l'ancienne adresse dans toute configuration
de poste où elle resterait. Aucun secret n'est affiché.
"""
import base64, http.client, ipaddress, json, os, socket, ssl, sys

WAZO_IP = os.environ.get('WAZO_IP', '10.77.0.10')
SEC = os.environ.get('TELORA_SECRETS', '/opt/telora/secrets')
PORT = int(os.environ.get('WAZO_PORT', '443'))  # tests seulement
PROVD = 'application/vnd.proformatique.provd+json'
ctx = ssl.create_default_context(cafile=f'{SEC}/wazo-ca.crt')
TOK = None


def call(method, path, body=None, tenant=None, basic=None):
    sock = ctx.wrap_socket(socket.create_connection((WAZO_IP, PORT), 30), server_hostname='localhost')
    c = http.client.HTTPSConnection('localhost', PORT, context=ctx, timeout=30); c.sock = sock
    t = PROVD if path.startswith('/provd/') else 'application/json'
    h = {'Accept': t, 'Host': 'localhost'}
    if body is not None: h['Content-Type'] = t
    if TOK: h['X-Auth-Token'] = TOK
    if tenant: h['Wazo-Tenant'] = tenant
    if basic: h['Authorization'] = 'Basic ' + base64.b64encode(basic.encode()).decode()
    c.request(method, '/api' + path, body=json.dumps(body) if body is not None else None, headers=h)
    r = c.getresponse(); raw = r.read()
    if r.status >= 300: raise RuntimeError(f'{method} {path} -> {r.status} {raw[:200].decode(errors="replace")}')
    return json.loads(raw) if raw else None


def remplacer(v, old, new):
    """Remplace l'adresse, seule ou dans une adresse web, sans toucher 1.2.3.45 pour 1.2.3.4."""
    if isinstance(v, dict): return {k: remplacer(x, old, new) for k, x in v.items()}
    if isinstance(v, list): return [remplacer(x, old, new) for x in v]
    if not isinstance(v, str): return v
    out, i = '', 0
    while (j := v.find(old, i)) >= 0:
        k = j + len(old)
        seul = not (j and (v[j - 1].isdigit() or v[j - 1] == '.')) and not (k < len(v) and v[k].isdigit())
        out += v[i:j] + (new if seul else old); i = k
    return out + v[i:]


def adresse(old, new):
    ts = [t for t in call('GET', '/confd/1.1/sip/transports')['items'] if t.get('name') == 'transport-udp']
    if not ts: sys.exit('ERREUR : transport-udp introuvable dans Wazo')
    ext = ('external_signaling_address', 'external_media_address')
    opts = [o for o in ts[0].get('options', []) if o[0] not in ext] + [[k, new] for k in ext]
    call('PUT', f"/confd/1.1/sip/transports/{ts[0]['uuid']}", {'name': ts[0]['name'], 'options': opts})
    print('  OK transport SIP')

    r = next((x for x in call('GET', '/confd/1.1/registrars')['items'] if x.get('id') == 'default'), None)
    if not r: sys.exit('ERREUR : registrar default introuvable dans Wazo')
    r = {k: v for k, v in r.items() if k not in ('links', 'deletable')}
    call('PUT', '/confd/1.1/registrars/default', dict(r, main_host=new, proxy_main_host=new))
    print('  OK registrar (et postes qui en dépendent)')

    call('PUT', '/confd/1.1/provisioning/networking', {'provision_host': new})
    print('  OK adresse de provisioning')

    n = 0
    for c in call('GET', '/provd/0.2/cfg_mgr/configs')['configs']:
        neuf = remplacer(c, old, new)
        if c.get('id') == 'base': neuf.setdefault('raw_config', {})['X_xivo_phonebook_ip'] = new
        if neuf != c: call('PUT', f"/provd/0.2/cfg_mgr/configs/{c['id']}", {'config': neuf}); n += 1
    print(f'  OK annuaire et configurations de postes ({n} corrigée(s))')


def resync():
    ok = ko = 0
    for t in call('GET', '/auth/0.1/tenants')['items']:
        for d in call('GET', '/confd/1.1/devices?limit=1000', tenant=t['uuid'])['items']:
            if d.get('status') != 'configured': continue
            try: call('GET', f"/confd/1.1/devices/{d['id']}/synchronize", tenant=t['uuid']); ok += 1
            except RuntimeError as e: ko += 1; print(f"  ÉCHEC {d.get('mac')} : {e}"[:200])
    print(f'  {ok} poste(s) prévenu(s), {ko} en échec')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a != ['--resync']:
        try: old, new = (str(ipaddress.IPv4Address(x)) for x in a)
        except ValueError: sys.exit(__doc__)
    e = dict(l.strip().split('=', 1) for l in open(f'{SEC}/wazo-backend.env') if '=' in l)
    TOK = call('POST', '/auth/0.1/token', {'expiration': 600}, basic=f"{e['WAZO_USER']}:{e['WAZO_PASSWORD']}")['data']['token']
    resync() if a == ['--resync'] else adresse(old, new)
