#!/usr/bin/env python3
"""Mesures du serveur pour Telora (Admin, Charge du serveur). Voir docs/charge-serveur.md.

Tourne en root sur l'hôte, chaque minute (telora-charge.timer). Ne fait que lire : la machine
entière, le conteneur Wazo et les conteneurs de Telora. Les autres applications du serveur ne
sont jamais lues ni nommées, seul le total de la machine les contient. Telora reçoit le résultat
dans un fichier en lecture seule et ne peut rien demander à ce script.

    sudo python3 deploy/telora-charge.py --install    pose le script et le minuteur
"""
import datetime as dt, glob, json, os, re, shutil, subprocess, sys, time

BASE = os.environ.get('TELORA_CHARGE', '/var/lib/telora-charge')   # variables : tests et installation
APP = os.environ.get('TELORA_APP', '/opt/telora/app')
SITES = os.environ.get('TELORA_SITES', '').split()
RACINE = os.environ.get('TELORA_RACINE', '')                       # tests : faux /proc et /sys
SAUVE = '/var/backups/telora'                                      # dernière sauvegarde : fichier le plus récent
ETAT, AVANT = f'{BASE}/etat/etat.json', f'{BASE}/avant.json'
SERVICES = ['asterisk', 'postgresql', 'nginx', 'rabbitmq-server', 'wazo-agentd', 'wazo-agid', 'wazo-amid', 'wazo-auth',
            'wazo-call-logd', 'wazo-calld', 'wazo-confd', 'wazo-confgend', 'wazo-dird', 'wazo-provd']
# Une seule entrée dans le conteneur par minute, commande fixe, lecture seule.
WAZO = r"""
asterisk -rx 'core show channels count'; echo @@
asterisk -rx 'pjsip show registrations'; echo @@
asterisk -rx 'pjsip show channelstats'; echo @@
P=$(pidof -s asterisk); ls /proc/$P/fd | wc -l; awk '/^Max open files/{print $4}' /proc/$P/limits; echo @@
cat /proc/net/snmp; echo @@
cat /sys/fs/cgroup/cpu.stat; echo @@
cat /sys/fs/cgroup/memory.current; grep '^inactive_file ' /sys/fs/cgroup/memory.stat; echo @@
systemctl show -p Id,LoadState,ActiveState,NRestarts """ + ' '.join(f'{s}.service' for s in SERVICES)


def lire(p):
    try:
        with open(RACINE + p) as f: return f.read()
    except OSError: return ''


def lance(*cmd, delai=25):
    try: r = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=delai)
    except (OSError, subprocess.TimeoutExpired): return None
    return r.stdout.decode(errors='replace') if r.returncode == 0 else None


def entier(t, motif):
    m = re.search(motif, t or '', re.M); return int(m[1]) if m else None


def champs(t): return {k: int(v) for k, v in re.findall(r'^(\w+):?\s+(\d+)', t or '', re.M)}


# ---------- machine ----------
def machine(c):
    """Mesures de la machine entière ; c reçoit les compteurs, comparés à la minute d'avant."""
    m = champs(lire('/proc/meminfo')); stat = lire('/proc/stat'); vm = champs(lire('/proc/vmstat'))
    t = [int(x) for x in stat.split('\n')[0].split()[1:9]]     # user nice system idle iowait irq softirq steal
    if len(t) == 8: c.update(cpu_total=sum(t), cpu_repos=t[3] + t[4], cpu_attente=t[4], cpu_vole=t[7])
    c['oom'] = vm.get('oom_kill')
    out = {'coeurs': len(re.findall(r'^cpu\d', stat, re.M)) or None}
    if m.get('MemTotal'):
        out.update(mem=(m['MemTotal'] - m.get('MemAvailable', 0)) * 1024, memTotal=m['MemTotal'] * 1024,
                   swap=(m.get('SwapTotal', 0) - m.get('SwapFree', 0)) * 1024, swapTotal=m.get('SwapTotal', 0) * 1024)
    try:
        s = os.statvfs(RACINE + '/'); out.update(disque=(s.f_blocks - s.f_bfree) * s.f_frsize, disqueTotal=(s.f_blocks - s.f_bfree + s.f_bavail) * s.f_frsize)
        if s.f_files: out['inodes'] = round((1 - s.f_ffree / s.f_files) * 100, 1)
    except OSError: pass
    n, mx = lire('/proc/sys/net/netfilter/nf_conntrack_count').strip(), lire('/proc/sys/net/netfilter/nf_conntrack_max').strip()
    if n.isdigit() and mx.isdigit(): out.update(suivi=int(n), suiviMax=int(mx))
    wan = next((l.split()[0] for l in lire('/proc/net/route').split('\n')[1:] if len(l.split()) > 1 and l.split()[1] == '00000000'), None)
    if wan and re.fullmatch(r'[\w.-]+', wan):
        def net(k): v = lire(f'/sys/class/net/{wan}/{k}').strip(); return int(v) if re.fullmatch(r'-?\d+', v) else None
        c.update(rx=net('statistics/rx_bytes'), tx=net('statistics/tx_bytes'), paquets=(net('statistics/rx_packets') or 0) + (net('statistics/tx_packets') or 0),
                 jetes=sum(net(f'statistics/{k}') or 0 for k in ('rx_dropped', 'tx_dropped', 'rx_errors', 'tx_errors')))
        v = net('speed')
        if v and v > 0: out['debitMax'] = v
    return out


# ---------- Wazo ----------
def voix(t):
    """Perte et gigue des appels en cours, d'après les rapports RTP d'Asterisk."""
    pertes, gigues = [], []
    for l in (t or '').split('\n'):
        m = re.search(r'\d\d:\d\d:\d\d\s+\S+\s+\d+K?\s+\d+K?\s+(\d+)\s+([\d.]+)\s+\d+K?\s+\d+K?\s+(\d+)\s+([\d.]+)', l)
        if m and int(m[1]) <= 100 and int(m[3]) <= 100: pertes.append(max(int(m[1]), int(m[3]))); gigues.append(max(float(m[2]), float(m[4])) * 1000)
    if not pertes: return {}
    n = len(pertes)
    return {'perte': round(sum(pertes) / n, 2), 'gigue': round(sum(gigues) / n, 1), 'mauvais': round(sum(p >= 3 or g >= 30 for p, g in zip(pertes, gigues)) * 100 / n, 1)}


def wazo(c):
    brut = lance('incus', 'exec', 'wazo', '--', 'sh', '-c', WAZO); p = (brut or '').split('@@')
    if len(p) != 8: return None
    out = {'canaux': entier(p[0], r'^(\d+) active channel'), 'appels': entier(p[0], r'^(\d+) active call'), **voix(p[2])}
    if 'Unable to connect' in p[0]: out['appels'] = None
    noms = [l for l in p[1].split('\n') if re.search(r'\b(Registered|Unregistered|Rejected|Stopped)\b', l)]
    if out['appels'] is not None: out.update(trunks=len(noms), trunksOk=sum(re.search(r'\bRegistered\b', l) is not None for l in noms))
    f = p[3].split()
    if len(f) == 2 and f[0] != '0' and f[1].isdigit(): out.update(fichiers=int(f[0]), fichiersMax=int(f[1]))
    udp = [l.split()[1:] for l in p[4].split('\n') if l.startswith('Udp:')]
    if len(udp) == 2: d = dict(zip(*udp)); c['udp'] = int(d.get('RcvbufErrors', 0)) + int(d.get('SndbufErrors', 0))
    c['wazo_cpu'] = champs(p[5]).get('usage_usec')
    m = p[6].split()
    if m and m[0].isdigit(): out['mem'] = int(m[0]) - (int(m[2]) if len(m) == 3 else 0)
    arret, relances = [], 0
    for bloc in p[7].strip().split('\n\n'):
        d = dict(l.split('=', 1) for l in bloc.split('\n') if '=' in l)
        if d.get('LoadState') != 'loaded': continue
        relances += int(d.get('NRestarts') or 0)
        if d.get('ActiveState') != 'active': arret.append(d['Id'].removesuffix('.service'))
    c['wazo_relances'] = relances; out['arretes'] = sorted(arret)
    return out


# ---------- Telora ----------
def telora(c):
    """Seulement les conteneurs lancés depuis le dossier de Telora."""
    ids = (lance('docker', 'ps', '-aq', '--filter', f'label=com.docker.compose.project.working_dir={APP}') or '').split()
    if not ids: return None
    brut = lance('docker', 'inspect', '-f', '{{index .Config.Labels "com.docker.compose.service"}} {{.State.Status}} {{.State.Pid}} {{.RestartCount}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}}', *ids)
    if brut is None: return None
    mem, arret = 0, []
    cpu, relances = 0, 0
    for l in brut.strip().split('\n'):
        nom, etat, pid, n, sante = l.split()
        relances += int(n)
        if etat != 'running' or sante == 'unhealthy': arret.append(nom); continue
        cg = re.search(r'^0::(/.*)$', lire(f'/proc/{pid}/cgroup'), re.M)
        if not cg: continue
        d = f'/sys/fs/cgroup{cg[1]}'
        cpu += champs(lire(f'{d}/cpu.stat')).get('usage_usec', 0)
        mem += int(lire(f'{d}/memory.current').strip() or 0) - champs(lire(f'{d}/memory.stat')).get('inactive_file', 0)
    c.update(telora_cpu=cpu, telora_relances=relances)
    return {'mem': mem, 'arretes': sorted(arret)}


def certificats():
    """Jours avant expiration du premier certificat de Telora qui tombe."""
    j = []
    for s in SITES:
        out = lance('openssl', 'x509', '-enddate', '-noout', '-in', f'{RACINE}/etc/letsencrypt/live/{s}/fullchain.pem')
        m = re.search(r'notAfter=(.+) GMT', out or '')
        if m: j.append((dt.datetime.strptime(m[1], '%b %d %H:%M:%S %Y') - dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)).total_seconds() / 86400)
    return round(min(j), 1) if j else None


def sauvegarde():
    f = [os.path.getmtime(p) for p in glob.glob(f'{RACINE}{SAUVE}/*') if os.path.isfile(p)]
    return round((time.time() - max(f)) / 86400, 2) if f else None


# ---------- assemblage ----------
def ecart(c, a, k):
    """Avancée d'un compteur depuis la minute d'avant ; rien s'il est reparti de zéro."""
    x, y = c.get(k), a.get(k)
    return None if x is None or y is None or x < y else x - y


def tour():
    c = {'t': time.monotonic()}
    m, w, t = machine(c), wazo(c), telora(c)
    try:
        with open(AVANT) as f: a = json.load(f)
    except (OSError, ValueError): a = {}
    dt_ = c['t'] - a.get('t', c['t'])
    if 5 < dt_ < 600:      # sinon premier passage, ou serveur redémarré : pas de débit
        d = lambda k: ecart(c, a, k)
        tot = d('cpu_total')
        if tot:
            for nom, k in (('attente', 'cpu_attente'), ('vole', 'cpu_vole')):
                if d(k) is not None: m[nom] = round(d(k) * 100 / tot, 2)
            if d('cpu_repos') is not None: m['cpu'] = round(100 - d('cpu_repos') * 100 / tot, 2)
        for nom in ('rx', 'tx'):
            if d(nom) is not None: m[nom] = round(d(nom) * 8 / 1e6 / dt_, 3)
        if d('paquets') and d('jetes') is not None: m['jetes'] = round(d('jetes') * 100 / (d('paquets') + d('jetes')), 3)
        if d('oom') is not None: m['tues'] = d('oom')
        for app, nom in ((w, 'wazo'), (t, 'telora')):
            if app is None: continue
            if d(f'{nom}_cpu') is not None: app['cpu'] = round(d(f'{nom}_cpu') / 1e6 / dt_, 4)
            # Conteneur recréé : les relances repartent de zéro.
            if d(f'{nom}_relances') is not None: app['relances'] = d(f'{nom}_relances')
        if w is not None and d('udp') is not None: w['udpPerdus'] = d('udp')
    e = {'vu': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'machine': m, 'wazo': w, 'telora': t, 'certificat': certificats(), 'sauvegarde': sauvegarde()}
    for p, v, mode in ((AVANT, c, 0o600), (ETAT, e, 0o644)):
        with open(p + '.tmp', 'w') as f: json.dump(v, f)
        os.chmod(p + '.tmp', mode); os.replace(p + '.tmp', p)


def unites(sites):
    return {
        'telora-charge.service': f"""[Unit]
Description=Telora : mesures du serveur pour la page Admin
After=incus.service docker.service
[Service]
Type=oneshot
TimeoutStartSec=55
Environment=TELORA_APP={APP}
Environment="TELORA_SITES={' '.join(sites)}"
ExecStart=/usr/bin/python3 -I /usr/local/sbin/telora-charge
Nice=10
ProtectSystem=strict
PrivateTmp=yes
NoNewPrivileges=yes
ReadWritePaths={BASE}
RuntimeDirectory=telora-charge
Environment=INCUS_CONF=/run/telora-charge
""",
        'telora-charge.timer': """[Unit]
Description=Telora : relève les mesures du serveur chaque minute
[Timer]
OnCalendar=*-*-* *:*:30
AccuracySec=2s
[Install]
WantedBy=timers.target
"""}


def installer():
    """Rejoué à chaque déploiement."""
    env = ''
    try:
        with open(f'{APP}/.env') as f: env = f.read()
    except OSError: pass
    m = re.search(r'^APP_ORIGIN=https://([a-z0-9.-]+)', env, re.M)
    sites = ([m[1]] if m else []) + ['prov.appgcd.fr']
    os.makedirs(f'{BASE}/etat', exist_ok=True); os.chmod(BASE, 0o755); os.chmod(f'{BASE}/etat', 0o755)
    cible = '/usr/local/sbin/telora-charge'
    shutil.copyfile(os.path.abspath(__file__), f'{cible}.neuf'); os.chmod(f'{cible}.neuf', 0o755); os.replace(f'{cible}.neuf', cible)
    for n, t in unites(sites).items():
        with open(f'/etc/systemd/system/{n}', 'w') as f: f.write(t)
    subprocess.run(['systemctl', 'daemon-reload'], check=True)
    subprocess.run(['systemctl', 'enable', '--quiet', '--now', 'telora-charge.timer'], check=True)
    print('Mesures du serveur : service installé')


if __name__ == '__main__':
    if os.geteuid() != 0 and not RACINE: sys.exit('À lancer en root (sudo).')
    installer() if '--install' in sys.argv[1:] else tour()
