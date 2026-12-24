# Vue du parc

Écran `/parc` : les postes en panne chez tous les clients, avec la cause, et des actions
groupées. Un partenaire n'y voit que ses clients, sans les actions.

## Causes

| Cause | Règle | Panne |
|---|---|---|
| Site coupé | au moins deux postes, tous muets, derrière la même adresse ou chez le même client | oui |
| Ne répond plus | ce poste seul n'a plus aucun compte enregistré | oui |
| Combinés absents | la borne a des comptes enregistrés, mais pas tous | oui |
| Non configuré | l'équipement n'est pas « configured » dans Wazo | oui |
| Réglages non appliqués | envoi en échec, ou pas relu par le poste dans le délai de l'Admin | oui |
| Jamais branché | poste préparé, sans adresse ni modèle connus | non |
| Logiciel ancien | Yealink dont une version plus récente, pour le même matériel, est installée dans Wazo | non |

Les règles sont dans `backend/src/parc/parc.rules.ts`. Si Asterisk ne donne aucun état, aucun poste
n'est déclaré en panne. Un client illisible est nommé à l'écran. Si 80 % des postes d'au moins trois
clients sont muets, l'écran signale une panne probable du serveur.

## Depuis quand

Telora lit le parc toutes les 2 minutes et range le début de chaque panne dans la table `PosteDown`.
Une panne déjà là au démarrage de Telora est affichée « Plus de … », car son vrai début est inconnu.

## Actions groupées (équipes GC)

- **Renvoyer les réglages**, maintenant (100 postes au plus) ou cette nuit (500 au plus).
- **Redémarrer** : NOTIFY `check-sync;reboot=true` par le compte SIP du poste, comme les greffons de Wazo.
- **Mettre à jour cette nuit** : le poste relit sa configuration, qui contient l'adresse du logiciel
  installé dans Wazo. Le paquet doit être installé dans Wazo, Telora ne le fait pas.

Un poste en communication n'est jamais touché par un envoi immédiat. Un poste hors ligne n'est pas
appelé : sa configuration est prête, il la lit en redémarrant. L'envoi s'arrête après 5 échecs de suite.
Une ligne par client est écrite dans le journal. Les actions de nuit passent par la tâche de nuit
(`clock.service.ts`) et sont refusées si elle est arrêtée dans l'Admin.
