#!/usr/bin/env python3
"""Vérifie qu'un serveur Telora + Wazo est complet. Lecture seule : ne change rien.

A lancer en root sur l'hôte, après une installation ou une migration
(docs/migration.md), et à chaque doute :
    sudo python3 deploy/verifier-serveur.py [adresse publique]

Contrôle tout ce qui dépend de l'adresse du serveur ou se règle hors de Telora
(DNS, pare-feu, Wazo, provisioning, déploiement). Code de sortie 1 si un point
est en échec. Aucun secret n'est affiché.
"""
import base64, http.client, json, os, socket, ssl, subprocess, sys, urllib.request

WAZO_IP = os.environ.get('WAZO_IP', '10.77.0.10')
SEC = '/opt/telora/secrets'
APP = '/opt/telora/app'
PROV_URL = 'https://prov.appgcd.fr'
KO = []


def ok(l): print(f'  OK     {l}')
def ko(l, quoi):
    KO.append(l); print(f'  ÉCHEC  {l} : {quoi}')
def check(l, f):
    try:
        r = f()
        if r is True or r is None: ok(l)
        else: ko(l, r)
    except Exception as e:  # un point qui plante ne doit pas cacher les autres
        ko(l, f'{type(e).__name__} {e}'[:200])


def sh(*a):
    return subprocess.run(a, capture_output=True, text=True, timeout=20)


def env_file(p):
    return dict(l.strip().split('=', 1) for l in open(p) if '=' in l)


PORTS = env_file(f'{APP}/.env') if os.path.exists(f'{APP}/.env') else {}
FRONT, BACK = PORTS.get('TELORA_FRONT_PORT') or '4100', PORTS.get('TELORA_BACK_PORT') or '4101'
ORIGINE = (PORTS.get('APP_ORIGIN') or 'https://telora.quentindurant.com').rstrip('/')
NOMS = [ORIGINE.split('://')[1], 'prov.appgcd.fr']

IP = sys.argv[1] if len(sys.argv) > 1 else sh('ip', '-4', 'route', 'get', '1.1.1.1').stdout.split(' src ')[1].split()[0]
print(f'Serveur : adresse publique {IP}\n')

# ---------- Wazo (compte telora-backend, comme le backend) ----------
ctx = None
TOK = None


def wazo(path):
    global TOK, ctx
    ctx = ctx or ssl.create_default_context(cafile=f'{SEC}/wazo-ca.crt')
    sock = ctx.wrap_socket(socket.create_connection((WAZO_IP, 443), 15), server_hostname='localhost')
    c = http.client.HTTPSConnection('localhost', 443, context=ctx, timeout=15); c.sock = sock
    h = {'Accept': 'application/json', 'Host': 'localhost'}
    if TOK is None:
        e = env_file(f'{SEC}/wazo-backend.env')
        h2 = dict(h, **{'Content-Type': 'application/json', 'Authorization': 'Basic ' + base64.b64encode(f"{e['WAZO_USER']}:{e['WAZO_PASSWORD']}".encode()).decode()})
        c.request('POST', '/api/auth/0.1/token', body=json.dumps({'expiration': 300}), headers=h2)
        r = c.getresponse(); TOK = json.loads(r.read())['data']['token']
        sock = ctx.wrap_socket(socket.create_connection((WAZO_IP, 443), 15), server_hostname='localhost')
        c = http.client.HTTPSConnection('localhost', 443, context=ctx, timeout=15); c.sock = sock
    # wazo-provd exige son propre type de contenu (comme WazoService.provd).
    acc = 'application/vnd.proformatique.provd+json' if path.startswith('/provd/') else 'application/json'
    c.request('GET', '/api' + path, headers=dict(h, **{'X-Auth-Token': TOK, 'Accept': acc}))
    r = c.getresponse(); raw = r.read()
    if r.status != 200: raise RuntimeError(f'{path} -> {r.status}')
    return json.loads(raw)


def egal(attendu, vu, quoi):
    return True if str(vu or '') == str(attendu) else f'{quoi} = « {vu or "vide"} », attendu « {attendu} »'


def transport():
    t = next((x for x in wazo('/confd/1.1/sip/transports')['items'] if x.get('name') == 'transport-udp'), None)
    if not t: return 'transport-udp introuvable'
    o = dict((k, v) for k, v in t.get('options', []))
    for k in ('external_signaling_address', 'external_media_address'):
        r = egal(IP, o.get(k), k)
        if r is not True: return r


def registrar():
    reg = next((x for x in wazo('/confd/1.1/registrars')['items'] if x.get('id') == 'default'), None)
    if not reg: return 'registrar default introuvable'
    for k in ('main_host', 'proxy_main_host'):
        r = egal(IP, reg.get(k), k)
        if r is not True: return r


def networking():
    n = wazo('/confd/1.1/provisioning/networking')
    return egal(IP, n.get('provision_host'), 'provision_host') if n.get('provision_http_base_url') == PROV_URL \
        else f"provision_http_base_url = « {n.get('provision_http_base_url')} », attendu « {PROV_URL} »"


def phonebook():
    c = wazo('/provd/0.2/cfg_mgr/configs/base')['config'].get('raw_config', {})
    return egal(IP, c.get('X_xivo_phonebook_ip'), 'X_xivo_phonebook_ip')


def trunks():
    eps = wazo('/confd/1.1/endpoints/sip?recurse=true&limit=1000')['items']
    reg = [e for e in eps if e.get('registration_section_options')]
    return True if reg or not wazo('/confd/1.1/trunks?recurse=true&limit=1')['items'] else 'aucun trunk avec enregistrement'


# ---------- hôte ----------
def dns(n):
    return lambda: egal(IP, socket.gethostbyname(n), n)


def nft_sip():
    r = sh('nft', 'list', 'table', 'ip', 'wazonat')
    if r.returncode: return 'table wazonat absente : lancer « bash deploy/wazo-nat.sh --install »'
    return True if '5060' in r.stdout and 'dnat to' in r.stdout else 'SIP (5060) non redirigé vers le Wazo'


def fail2ban():
    r = sh('incus', 'exec', 'wazo', '--', 'fail2ban-client', 'status')
    return True if 'asterisk-wazo' in r.stdout else 'jail asterisk-wazo absente : Wazo exposé sans protection'


def service(nom):
    return lambda: True if sh('systemctl', 'is-enabled', nom).stdout.strip() == 'enabled' else f'{nom} non activé au démarrage'


def deploy_a_jour():
    a, b = f'{APP}/deploy/telora-deploy.sh', '/usr/local/sbin/telora-deploy'
    if not os.path.exists(b): return 'absent : lancer deploy/setup-cicd.sh'
    return True if open(a, 'rb').read() == open(b, 'rb').read() else 'copie installée différente du dépôt : sudo install -m 755 deploy/telora-deploy.sh /usr/local/sbin/telora-deploy'


def http_ok(url):
    def f():
        with urllib.request.urlopen(url, timeout=10) as r: return True if r.status == 200 else f'HTTP {r.status}'
    return f


print('Hôte')
for n in NOMS: check(f'DNS {n} pointe sur ce serveur', dns(n))
check('Pare-feu : SIP et voix redirigés vers le Wazo', nft_sip)
check('fail2ban actif dans le Wazo', fail2ban)
check('Pare-feu Wazo réappliqué au démarrage', service('wazo-nat.service'))
check('Mise à jour de Wazo depuis Telora', service('telora-maj-wazo.timer'))
check('Mesures du serveur', service('telora-charge.timer'))
check('Script de déploiement à jour', deploy_a_jour)
check('Secrets présents (.env, compte Wazo, CA)', lambda: [p for p in (f'{APP}/.env', f'{SEC}/wazo-backend.env', f'{SEC}/wazo-ca.crt') if not os.path.exists(p)] or True)
check('Telora répond (API)', http_ok(f'http://127.0.0.1:{BACK}/api/health'))
check('Telora répond (pages)', http_ok(f'http://127.0.0.1:{FRONT}/login'))
check('Telora répond depuis internet', http_ok(f'{ORIGINE}/api/health'))

print('\nWazo')
check('NAT du serveur (transport-udp → adresse publique)', transport)
check('Serveur SIP donné aux postes (registrar)', registrar)
check('Adresse de provisioning', networking)
check('Annuaire des postes (provd base)', phonebook)
check('Trunk opérateur avec enregistrement', trunks)

print(f'\n{"Tout est en place." if not KO else f"{len(KO)} point(s) à corriger : voir docs/migration.md."}')
sys.exit(1 if KO else 0)
