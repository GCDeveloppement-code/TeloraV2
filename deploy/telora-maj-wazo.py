#!/usr/bin/env python3
"""Mise à jour de Wazo demandée depuis Telora (Admin, Mise à jour Wazo). Voir docs/admin.md.

Tourne en root sur l'hôte, chaque minute (telora-maj-wazo.timer). Telora n'a aucun droit
sur le serveur : il dépose une demande (une date et une version) dans un dossier, et ce
script est seul à décider quoi lancer. Rien de la demande ne sert à composer une commande.

    sudo python3 deploy/telora-maj-wazo.py --install    pose le script, le minuteur et les dossiers

Déroulé : vérifications et téléchargement (sans coupure), arrêt et copie du conteneur,
mise à jour, contrôle. Si Wazo ne va pas bien ensuite, la copie est remise en place.
"""
import datetime as dt, fcntl, json, os, re, shutil, stat, subprocess, sys, time

BASE = os.environ.get('TELORA_MAJ', '/var/lib/telora-maj')      # variables : tests seulement
LOG = os.environ.get('TELORA_MAJ_LOG', '/var/log/telora-maj-wazo.log')
PAS = float(os.environ.get('TELORA_MAJ_PAS', '10'))              # secondes entre deux contrôles
DEMANDE, ETAT = f'{BASE}/demande/demande.json', f'{BASE}/etat/etat.json'
CT, PREFIXE, GARDER = 'wazo', 'telora-avant-', 2
RETARD_MAX = dt.timedelta(minutes=30)   # serveur éteint à l'heure dite : on ne coupe pas la téléphonie plus tard
ESSAIS = 60                             # 60 x 10 s : 10 minutes pour que Wazo réponde
MARGE = 5 * 1024 ** 3                   # place à laisser libre après la copie
SERVICES = ['asterisk', 'postgresql', 'nginx', 'wazo-auth', 'wazo-confd', 'wazo-calld', 'wazo-provd']


class Refus(Exception):
    """Arrêt avant toute modification de Wazo."""


def maintenant(): return dt.datetime.now(dt.timezone.utc)
def iso(d): return d.strftime('%Y-%m-%dT%H:%M:%SZ')


def journal(t):
    with open(LOG, 'a') as f: f.write(f'{time.strftime("%F %T")} {t}\n')


def lance(*cmd, delai=600):
    """Lance une commande, garde sa sortie au journal. Rend (code, sortie)."""
    try:
        r = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=delai)
        code, out = r.returncode, r.stdout.decode(errors='replace')
    except subprocess.TimeoutExpired as e: code, out = 124, (e.stdout or b'').decode(errors='replace')
    except OSError as e: code, out = 127, str(e)
    journal(f'$ {" ".join(cmd)} -> {code}\n{out.rstrip()}')
    return code, out


def dedans(*cmd, delai=600): return lance('incus', 'exec', CT, '--', *cmd, delai=delai)


# ---------- demande et état ----------
def lire_etat():
    try:
        with open(ETAT) as f: return json.load(f)
    except (OSError, ValueError): return {}


def ecrire_etat(e, **k):
    e.update(k, vu=iso(maintenant()))
    with open(ETAT + '.tmp', 'w') as f: json.dump(e, f, ensure_ascii=False)
    os.chmod(ETAT + '.tmp', 0o644); os.replace(ETAT + '.tmp', ETAT)


def lire_demande():
    """Le dossier appartient à Telora : ni lien, ni gros fichier, ni valeur libre."""
    try: fd = os.open(DEMANDE, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError: return None
    with os.fdopen(fd, 'rb') as f:
        if not stat.S_ISREG(os.fstat(fd).st_mode): return None
        brut = f.read(2001)
    try:
        d = json.loads(brut) if len(brut) <= 2000 else {}
        if not re.fullmatch(r'[0-9a-f-]{36}', d['id']) or not re.fullmatch(r'\d{2}\.\d{2}', d['vers']): return None
        m = re.fullmatch(r'(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d+)?Z', d['quand'])
        return {'id': d['id'], 'vers': d['vers'], 'quand': dt.datetime.fromisoformat(m[1]).replace(tzinfo=dt.timezone.utc)}
    except (ValueError, KeyError, TypeError, RecursionError): return None


def retirer_demande():
    try: os.unlink(DEMANDE)
    except OSError: pass


# ---------- Wazo ----------
def versions():
    """(installée, proposée), lues comme le fait wazo-upgrade."""
    out = dedans('env', 'LC_ALL=C', 'apt-cache', 'policy', 'wazo-platform')[1]
    def v(k):
        m = re.search(rf'^\s*{k}:.*?(\d{{2}}\.\d{{2}})', out, re.M); return m[1] if m else None
    return v('Installed'), v('Candidate')


def en_forme():
    etats = dedans('systemctl', 'is-active', *SERVICES, delai=60)[1].split()
    if etats != ['active'] * len(SERVICES): return False
    c, out = dedans('curl', '-s', '-m', '15', 'http://localhost:9486/1.1/wizard', delai=60)
    return c == 0 and re.search(r'"configured"\s*:\s*true', out) is not None


def attendre():
    for _ in range(ESSAIS):
        if en_forme(): return True
        time.sleep(PAS)
    return False


def sans_cle():
    """Vrai si une configuration de poste (mot de passe SIP) sort sans clé de provisioning."""
    for _ in range(12):      # 000 : wazo-provd n'écoute pas encore
        code = dedans('curl', '-s', '-m', '15', '-o', '/dev/null', '-w', '%{http_code}', 'http://localhost:8667/805ec0000000.cfg', delai=60)[1].strip()
        if code != '000': return code == '200'
        time.sleep(PAS)
    raise RuntimeError('Le provisioning des postes ne répond pas')


def operateurs():
    out = dedans('asterisk', '-rx', 'pjsip show registrations', delai=60)[1]
    return len(re.findall(r'\bRegistered\b', out))


def protege(essais=1):
    for i in range(essais):
        if 'asterisk-wazo' in dedans('fail2ban-client', 'status', delai=60)[1]: return True
        if i + 1 < essais: time.sleep(PAS)
    return False


def copies():
    c, out = lance('incus', 'query', f'/1.0/instances/{CT}/snapshots')
    try: noms = [u.rsplit('/', 1)[-1] for u in json.loads(out)] if c == 0 else []
    except (ValueError, AttributeError): noms = []
    return sorted((n for n in noms if n.startswith(PREFIXE)), key=lambda n: n[-13:])


def redemarrer():
    if lance('incus', 'list', f'^{CT}$', '-c', 's', '-f', 'csv')[1].strip() != 'RUNNING': lance('incus', 'start', CT)
    return attendre()


# ---------- déroulé ----------
def preparer(e, d):
    ecrire_etat(e, etape='telechargement')
    if not en_forme(): raise Refus('Wazo n’est pas en bon état avant la mise à jour')
    if dedans('apt-get', 'update', '-o', 'DPkg::Lock::Timeout=60')[0]: raise Refus('Dépôts de paquets injoignables')
    a, b = versions(); e['de'] = a
    if not a or not b: raise Refus('Version de Wazo illisible')
    if a == b: raise Refus(f'Wazo {a} est déjà la dernière version')
    if b != d['vers']: raise Refus(f'Le dépôt propose {b} et non {d["vers"]} : à revoir dans Telora')
    if dedans('wazo-upgrade', '-d', delai=3600)[0]: raise Refus('Téléchargement impossible')
    c, out = dedans('du', '-sxk', '/', delai=1200)       # du rend 1 si un fichier disparaît en route
    m = re.search(r'^(\d+)\s+/$', out, re.M)
    if not m: raise Refus('Taille de Wazo illisible')
    if shutil.disk_usage('/var/lib').free < int(m[1]) * 1024 + MARGE: raise Refus('Pas assez de place sur le disque pour la sauvegarde')


def sauvegarder(e):
    """Copie à l'arrêt : la base de Wazo est entière dedans."""
    ecrire_etat(e, etape='sauvegarde')
    nom = f'{PREFIXE}{e["de"].replace(".", "-")}-{time.strftime("%Y%m%d-%H%M")}'
    ok = lance('incus', 'stop', CT, '--timeout', '180')[0] == 0 and lance('incus', 'snapshot', 'create', CT, nom, delai=3600)[0] == 0
    if not redemarrer(): raise RuntimeError('Wazo ne répond plus après la sauvegarde')
    if not ok: raise Refus('Sauvegarde impossible')
    return nom


def restaurer(e, nom):
    ecrire_etat(e, etape='retour')
    lance('incus', 'stop', CT, '--force')
    return lance('incus', 'snapshot', 'restore', CT, nom, delai=3600)[0] == 0 and redemarrer()


def controler(e, avant):
    """Rend (ce qui oblige à revenir en arrière, ce qui est à regarder)."""
    ecrire_etat(e, etape='controle')
    if not attendre(): return 'Wazo ne répond pas', None
    if versions()[0] != e['vers']: return 'la version installée n’est pas la bonne', None
    if sans_cle() and not avant['sans_cle']: return 'les configurations des postes sortent sans clé', None
    if avant['protege'] and not protege(6): return 'la protection contre les intrusions ne tourne plus', None
    n = 0
    for _ in range(18):      # les opérateurs se réenregistrent en une à deux minutes
        n = operateurs()
        if n >= avant['operateurs']: return None, None
        time.sleep(PAS)
    return None, f'{n} opérateur{"s" if n > 1 else ""} enregistré{"s" if n > 1 else ""} sur {avant["operateurs"]}'


def mettre_a_jour(e, d):
    def fin(r, msg): journal(f'FIN {r} : {msg}'); ecrire_etat(e, phase='fini', resultat=r, message=msg, fin=iso(maintenant()))
    nom = None
    try:
        preparer(e, d)
        avant = {'sans_cle': sans_cle(), 'protege': protege(), 'operateurs': operateurs()}
        nom = sauvegarder(e)
        ecrire_etat(e, etape='installation', copie=nom)
        code = dedans('wazo-upgrade', '-f', delai=5400)[0]
        # 4 : Wazo est à jour et tourne, un script annexe a échoué (voir real-wazo-upgrade).
        souci, note = (f'wazo-upgrade a échoué (code {code})', None) if code not in (0, 4) else controler(e, avant)
        if souci:
            if restaurer(e, nom): return fin('restaure', f'Version {e["de"]} remise en place : {souci}')
            return fin('grave', f'{souci}, et le retour à la version {e["de"]} a échoué')
        for n in copies()[:-GARDER]: lance('incus', 'snapshot', 'delete', CT, n, delai=1800)
        note = note or ('un script annexe de Wazo a échoué' if code == 4 else None)
        fin('avertissement' if note else 'ok', f'À vérifier : {note}' if note else '')
    except Refus as x: fin('refus', str(x))
    except Exception as x:
        journal(f'erreur : {x!r}')
        try: remis = nom is not None and restaurer(e, nom)
        except Exception as y: journal(f'erreur : {y!r}'); remis = False
        if remis: fin('restaure', f'Version {e.get("de")} remise en place après une erreur imprévue')
        else: fin('grave', str(x) if isinstance(x, RuntimeError) else 'Erreur imprévue, voir le journal du serveur')


def tour():
    verrou = open(f'{BASE}/verrou', 'w')
    try: fcntl.flock(verrou, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError: return
    e = lire_etat()
    if e.get('phase') == 'encours':     # le verrou est libre : le serveur s'est arrêté en pleine mise à jour
        bon = redemarrer()
        copie = f' Copie d’avant : {e["copie"]}.' if e.get('copie') else ''
        ecrire_etat(e, phase='fini', resultat='grave', fin=iso(maintenant()),
                    message=f'Mise à jour interrompue par un arrêt du serveur. Wazo {"répond" if bon else "ne répond pas"}.{copie}')
        return
    d = lire_demande(); t = maintenant()
    if not d or d['id'] == e.get('id') or t < d['quand']: return ecrire_etat(e)
    e = {'id': d['id'], 'vers': d['vers'], 'debut': iso(t), 'phase': 'encours', 'etape': 'telechargement'}
    if t - d['quand'] > RETARD_MAX:
        ecrire_etat(e, phase='fini', resultat='refus', fin=iso(t), message='Heure prévue dépassée, le serveur ne tournait pas'); retirer_demande(); return
    ecrire_etat(e); retirer_demande()   # prise en compte avant d'agir : jamais deux fois la même demande
    journal(f'DÉBUT mise à jour vers {d["vers"]}')
    mettre_a_jour(e, d)


UNITES = {
    'telora-maj-wazo.service': """[Unit]
Description=Telora : mise à jour de Wazo demandée depuis la page Admin
After=incus.service network-online.target
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 -I /usr/local/sbin/telora-maj-wazo
""",
    'telora-maj-wazo.timer': """[Unit]
Description=Telora : regarde chaque minute si une mise à jour de Wazo est demandée
[Timer]
OnCalendar=minutely
AccuracySec=5s
[Install]
WantedBy=timers.target
"""}


def installer():
    """Rejoué à chaque déploiement. Le dossier de base est fermé aux autres comptes du serveur."""
    os.makedirs(BASE, exist_ok=True); os.chown(BASE, 0, 0); os.chmod(BASE, 0o700)
    for nom, uid, mode in (('demande', 1000, 0o700), ('etat', 0, 0o755)):   # 1000 : compte node du conteneur
        p = f'{BASE}/{nom}'; os.makedirs(p, exist_ok=True); os.chown(p, uid, uid); os.chmod(p, mode)
    if not os.path.exists(LOG): open(LOG, 'a').close()
    os.chmod(LOG, 0o640)
    shutil.copyfile(os.path.abspath(__file__), '/usr/local/sbin/telora-maj-wazo.neuf')
    os.chmod('/usr/local/sbin/telora-maj-wazo.neuf', 0o755); os.replace('/usr/local/sbin/telora-maj-wazo.neuf', '/usr/local/sbin/telora-maj-wazo')
    for n, t in UNITES.items():
        with open(f'/etc/systemd/system/{n}', 'w') as f: f.write(t)
    subprocess.run(['systemctl', 'daemon-reload'], check=True)
    subprocess.run(['systemctl', 'enable', '--quiet', '--now', 'telora-maj-wazo.timer'], check=True)
    print('Mise à jour de Wazo depuis Telora : service installé')


if __name__ == '__main__':
    if os.geteuid() != 0 and 'TELORA_MAJ' not in os.environ: sys.exit('À lancer en root (sudo).')
    installer() if '--install' in sys.argv[1:] else tour()
