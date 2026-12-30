# Diagnostic et simulation des appels

Deux usages d'un même calcul (`frontend/lib/appel.ts`, testé par `frontend/test/appel.test.ts`) :

- **« Pourquoi ça ne sonne pas ? »**, sur la fiche d'un numéro entrant ou d'un poste. Suit la
  version **publiée**, maintenant, avec l'état réel lu dans Wazo.
- **Simulation**, dans le schéma du plan d'appel. Suit le **brouillon** à la date et à l'heure
  choisies, et montre l'avant / après si la version publiée donne un autre résultat.
  La liste des changements résume aussi « Ce qui change pour les appelants ».

## Ce qui est lu en direct

`GET /clients/:id/ops/diag/live` (`backend/src/ops/diag.service.ts`), en lecture seule :

| Donnée | Source |
| --- | --- |
| Téléphone enregistré ou non | mêmes états que l'écran Postes, puis Asterisk pour les lignes sans téléphone |
| Ne pas déranger, renvois | confd, comme l'écran Présence et renvois |
| Trunk | calld `/trunks`, et confd pour savoir s'il s'enregistre |

Un trunk sans enregistrement (reconnu par adresse IP) est affiché comme « non vérifiable » : Wazo ne
sait pas dire s'il fonctionne. Un compte partenaire voit « liaison opérateur », sans nom ni détail.

## Règles de Wazo reprises

Vérifiées dans les sources de Wazo (wazo-asterisk-config, wazo-agid, wazo-confgend), pas sur un appel réel.

- **Horaire** : les périodes de fermeture passent d'abord, puis les plages ouvertes ; sinon c'est
  fermé. La minute de fin est comprise. Fuseau : Europe/Paris.
- **Personne** : son horaire, puis Ne pas déranger, puis renvoi immédiat, puis sonnerie.
- **Ne pas déranger** : aucun renvoi n'est suivi ; l'appel va sur la messagerie personnelle s'il y en a une.
- **Poste hors ligne** : le renvoi « sans réponse » ne joue pas, seule la destination « injoignable »
  compte. Telora ne règle pas cette dernière.
- **SVI** : l'annonce est rejouée après une touche sans suite ; au troisième essai, l'appel suit
  « Après 3 erreurs de saisie » (`abort_destination` : `invalid_destination` partirait dès la première).
- **Groupe et file** : les lignes des membres sonnent directement. Leurs renvois sont ignorés, et un
  membre en Ne pas déranger n'est pas appelé.
- **Messagerie personnelle** : celle de la première personne appelée prend l'appel en fin de
  parcours, sauf derrière une file.

## Ce qui n'est pas pris en compte

- Les lignes déjà en communication.
- Les agents déconnectés d'une file.
- Le contenu d'une destination réglée directement dans Wazo et inconnue de Telora.
