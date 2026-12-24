# Alertes sur Discord

Un webhook Discord par salon, comme pour Synapse. Une adresse de webhook permet d'écrire dans le salon
à qui la connaît : ne jamais la mettre dans le dépôt, un ticket ou une conversation.

| Salon | Ce qui arrive | Où mettre l'adresse |
| --- | --- | --- |
| telora-ci-cd | déploiement réussi, en échec, ou bloqué par la CI | GitHub, secret du dépôt `DISCORD_WEBHOOK_URL` |
| telora-securite | compte bloqué, trop d'essais de connexion depuis une IP, compte créé, réactivé, désactivé ou lien d'accès refait, liaison modifiée, clé Synapse refusée | Admin, Liaisons, « Salon sécurité » |
| telora-infra | Wazo ou la base ne répond plus depuis 3 contrôles (un par minute), disque sous 15 % libre, mesure de charge au-dessus de son seuil ([charge-serveur.md](charge-serveur.md)), puis retour à la normale | Admin, Liaisons, « Salon infra » |

Les deux adresses d'Admin sont chiffrées en base avec `TELORA_SECRET_KEY` et suivent donc la sauvegarde
de la base lors d'un changement de serveur. « Tester » envoie un message dans chaque salon renseigné.

- Les messages de sécurité contiennent des adresses IP, des noms et des adresses e-mail : garder les salons privés.
- Même alerte répétée (même IP) : une fois toutes les 10 min. Au plus 15 messages par salon en 10 min.
- Limite : si Telora ou le serveur entier est arrêté, il ne peut pas prévenir lui-même.

Ajouter une alerte de sécurité : `alert: 'ÉTIQUETTE'` dans l'appel à `audit.log` de l'action.
