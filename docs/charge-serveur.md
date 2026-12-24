# Charge du serveur

Page Admin, « Charge du serveur » : la place qui reste, ce qui bloquera en premier, « et si on ajoute
tant de clients », puis les mesures et leur courbe (24 h, 7 jours, 90 jours).

Seuls Telora, Wazo et le total de la machine sont mesurés. Les autres applications du serveur ne sont
jamais lues ni nommées : elles comptent dans le total, donc dans la place restante, sans détail.

## D'où viennent les mesures

1. `deploy/telora-charge.py` tourne sur l'hôte chaque minute (`telora-charge.timer`), en lecture seule :
   `/proc` et `/sys` pour la machine, une commande fixe dans le conteneur `wazo`, `docker` limité aux
   conteneurs de Telora, dates des certificats. Il écrit `/var/lib/telora-charge/etat/etat.json`.
2. Telora voit ce fichier en lecture seule (`/run/charge`) et ne peut rien demander au script : il n'a
   ni accès à Docker, ni à incus, ni à l'hôte.
3. `backend/src/load/` y ajoute les postes connectés, la base et ses propres temps de réponse, range le
   tout dans la table `LoadPoint` (par 10 minutes, puis par heure au bout de 8 jours, 100 jours gardés).

« Postes connectés » compte les équipements SIP joignables, trunks compris.

Le script est installé et mis à jour par chaque déploiement. À la main :

```bash
sudo python3 deploy/telora-charge.py --install
systemctl status telora-charge.timer
```

## Place restante

Pour chaque ressource : (limite − pic habituel des 7 derniers jours) / coût d'un poste. La plus petite
place gagne. La limite (80 %) et le nombre d'appels en même temps pour 100 postes (10) se règlent en
bas de page.

| Ressource | Coût d'un appel | Origine |
| --- | --- | --- |
| Processeur | 0,012 cœur | estimé, puis mesuré ici |
| Fichiers ouverts d'Asterisk | 11 | estimé, puis mesuré ici |
| Ports de voix | 4 | exact |
| Réseau | 0,1744 Mbit/s dans chaque sens (G.711) | exact ; débit du serveur à renseigner si la machine ne le donne pas |
| Pare-feu | 4 connexions, plus 1 par poste | exact |
| Mémoire | rien tant que ce n'est pas mesuré | mesuré ici, par poste |

L'estimation vient d'un essai du 24/12/2026 sur un Asterisk 20 de laboratoire, jamais sur la production :
50 appels enregistrés, sans transcodage, 0,0057 cœur et 11 fichiers par appel. Le processeur est doublé
par prudence, car Wazo travaille aussi à chaque appel. Dès que le serveur a vu assez d'appels
(200 relevés et 10 appels d'écart entre calme et pointe), sa propre mesure remplace l'estimation :
la page dit alors « Mesuré sur ce serveur ».

Le transcodage (G.722 vers G.711, par exemple) coûte plus cher et n'est pas dans l'estimation.

## Alertes

Dans le salon infra de Discord, quand un seuil est tenu plusieurs minutes de suite, puis au retour à la
normale. Seuils et durées : `METRICS` dans `backend/src/load/load.rules.ts`. Ce sont des valeurs d'usage,
à ajuster quand le parc sera en service. Le disque est annoncé par le contrôle déjà en place.

Pendant une mise à jour de Wazo, la téléphonie n'alerte pas.

## Sauvegardes

La page cherche le fichier le plus récent de `/var/backups/telora`. Aucune sauvegarde automatique n'existe
dans le dépôt au 24/12/2026 : la page le signale tant que ce dossier est vide.

## Limites

- Serveur ou Telora arrêté : personne ne prévient. Il faut une surveillance extérieure pour cela.
- La machine est virtuelle : ni température ni état des disques.
- Les causes d'appels échoués ne sont pas mesurées.
- La tendance demande 14 jours d'historique ; avant, la page le dit.
