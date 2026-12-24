# Page Admin

Réglages communs à tous les clients, réservés aux équipes GC (`/admin`, lien « Admin » sur l'accueil).

| Partie | Ce qui s'y règle | S'applique à |
| --- | --- | --- |
| Nouveaux clients | plages de numéros internes, appels sortants ouverts | clients créés ensuite |
| Modèles | modèles d'installation proposés à la création d'un client ([modeles.md](modeles.md)) | prochaine pose, jamais un client déjà réglé |
| Appels | sonnerie, files, destination sans réponse, horaires types, jours fériés | prochaine création chez un client |
| Opérateurs | modèles de trunk, codecs | prochains trunks |
| Postes | serveur de temps, tâche de nuit, délai « Pas rechargé », réglages de départ | tâche et délai : tout de suite ; réglages de départ : clients créés ensuite |
| Codes de service | codes étoile de Wazo | **tous les clients**, tout de suite |
| Serveur téléphonique | sections générales d'Asterisk (transferts, RTP, messagerie, files, conférences, SIP) | **tous les clients**, tout de suite |
| Mise à jour Wazo | version installée, dernière publiée, ce que change chaque version, bouton « Mettre à jour » | à l'heure choisie, avec un code de double authentification |
| Charge du serveur | place restante, « et si on ajoute », mesures et courbes ([charge-serveur.md](charge-serveur.md)) | limite et appels prévus : tout de suite |
| Alertes, Sécurité | seuils d'alerte, durée de connexion, blocage, liens d'accès | tout de suite |
| Liaisons | Synapse, RPS Yealink, salons Discord ([alertes-discord.md](alertes-discord.md)) | tout de suite, avec un code de double authentification |
| État, Journal | lecture seule | |

## Où sont rangées les valeurs

- Réglages de Telora : table `Setting`. Priorité : page Admin, puis variable du `.env`, puis valeur
  d'origine. Ils suivent donc la sauvegarde de la base lors d'une migration.
- Secrets (clés Synapse et RPS, adresses des salons Discord) : chiffrés avec `TELORA_SECRET_KEY`, jamais renvoyés à l'écran ni
  écrits dans le journal.
- Codes de service et serveur : dans Wazo seulement. Telora relit avant d'écrire et ne change que
  ce qui est demandé.
- Restent dans le `.env`, montrés dans « État » : adresses, compte Wazo, clé de chiffrement.

## Garde-fous

- Un enregistrement est refusé si un collègue a changé le même réglage entre-temps.
- Paramètres Asterisk verrouillés : ceux qui lancent une commande ou ouvrent des appels sortants
  (`backend/src/settings/server.catalog.ts`).
- Ports RTP : à ouvrir aussi dans le pare-feu (`deploy/wazo-nat.sh`), sinon les appels sont muets.
- Code de messagerie ou d'interception changé : les touches natives Yealink prennent le nouveau code
  quand elles sont réenregistrées.

## Mise à jour Wazo

Telora vérifie le 2 de chaque mois à 9 h (heure de Paris), ou avec « Vérifier maintenant ». Un contrôle
manqué est rattrapé dans l'heure. Les notes viennent du dépôt public `wazo-platform/wazo-platform.org`
(`raw.githubusercontent.com`, à autoriser en sortie du serveur) et sont gardées dans `Setting`, clé
`wazo.releases`. Les traductions sont dans `backend/src/settings/wazo-fr.ts` ; sans traduction, le texte
reste en anglais. Une traduction ajoutée s’applique à la vérification suivante.

### Bouton « Mettre à jour »

La téléphonie de tous les clients est coupée pendant la sauvegarde et l'installation. On choisit
l'heure (ce soir à 22 h par défaut), puis on donne son code de double authentification. Tant que
l'heure n'est pas arrivée, « Annuler » suffit.

Telora n'a aucun droit sur le serveur : ni clé, ni accès à Docker ou à incus. Il écrit une demande
(une date et une version) dans `/var/lib/telora-maj/demande`. Le service `telora-maj-wazo` de l'hôte
(`deploy/telora-maj-wazo.py`, lancé chaque minute) la contrôle et décide seul quoi lancer :

1. Wazo va bien, la version proposée est bien celle choisie, la place suffit, puis `wazo-upgrade -d` :
   sans coupure. Un refus à ce stade ne change rien.
2. Arrêt du conteneur, copie `telora-avant-<version>-<date>`, redémarrage. Les deux dernières restent.
3. `wazo-upgrade -f`.
4. Contrôle : services, version, configurations des postes toujours refusées sans clé, fail2ban,
   opérateurs enregistrés.
5. Si l'installation ou le contrôle échoue, la copie est remise en place toute seule. Un opérateur
   manquant est seulement signalé.

Si le serveur était éteint à l'heure dite, la mise à jour n'est pas faite plus de 30 minutes après.
Début et fin sont annoncés dans le salon infra de Discord, le résultat est dans le journal.

La copie est sur le même disque que Wazo : elle protège d'une mise à jour ratée, pas d'une panne du
serveur. Détail d'une mise à jour : `/var/log/telora-maj-wazo.log`. Revenir en arrière à la main :

```bash
sudo incus snapshot list wazo
sudo incus snapshot restore wazo telora-avant-26-11-20270102-2200
sudo incus start wazo   # s'il ne tourne pas
```

Le service est installé et mis à jour par chaque déploiement. À la main :
`sudo python3 deploy/telora-maj-wazo.py --install`.

## Ajouter un réglage

Une ligne dans `backend/src/settings/catalog.ts` (libellé, bornes, contrôle, valeur d'origine) : l'écran
la dessine tout seul. Le code la lit avec `num()` ou `stored()` de `settings/store.ts`.
