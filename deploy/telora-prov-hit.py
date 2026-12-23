#!/usr/bin/env python3
"""Signale à Telora chaque demande de provisioning (une adresse par ligne en entrée).

Lancé par Apache (CustomLog de deploy/apache-prov.conf), installé par telora-deploy.
Ne retarde jamais Apache : si Telora ne suit pas, les demandes en trop sont oubliées.
Rien n'est écrit nulle part : l'adresse contient la clé du client.
"""
import os, queue, sys, threading, urllib.request

ENV = os.environ.get('TELORA_ENV', '/opt/telora/app/.env')
FILE = queue.Queue(1000)


def envoyer():
    while (uri := FILE.get()) is not None:
        try:
            e = dict(l.strip().split('=', 1) for l in open(ENV) if '=' in l)
            url = f"http://127.0.0.1:{e.get('TELORA_BACK_PORT') or 4101}/api/internal/prov-hit"
            h = {'X-Prov-Uri': uri, 'X-Prov-Secret': e.get('PROV_HIT_SECRET', '')}
            urllib.request.urlopen(urllib.request.Request(url, data=b'', headers=h, method='POST'), timeout=2).close()
        except Exception: pass  # informatif seulement


t = threading.Thread(target=envoyer, daemon=True); t.start()
for ligne in sys.stdin.buffer:
    uri = ligne.decode('ascii', 'replace').strip()
    if uri:
        try: FILE.put_nowait(uri)
        except queue.Full: pass
try: FILE.put_nowait(None); t.join(5)
except queue.Full: pass
