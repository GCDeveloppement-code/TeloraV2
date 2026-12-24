# Tester un appel depuis Telora

Deux boutons lancent de **vrais** appels par Wazo. « Simuler » et « Pourquoi ça ne sonne pas ? » restent des calculs, sans appel ([diagnostic-appels.md](diagnostic-appels.md)).

| Bouton | Où | Ce qu'il fait |
| --- | --- | --- |
| Faire sonner | Fiche d'un poste, fiche d'un utilisateur | Sonne ce téléphone seul, 45 s au plus |
| Tester la route d'appel | Fiche d'un numéro entrant, panneau « Simuler » | Appelle le numéro dans Wazo et suit la version publiée, 2 min au plus |

Avant un essai de route, Telora annonce les téléphones qui peuvent sonner, les numéros extérieurs et la messagerie. Un pavé permet de répondre au SVI. L'essai continue si on change d'écran ; le bouton « Arrêter » raccroche.

## Fonctionnement

- Code : `backend/src/ops/call-test.service.ts`, routes `/clients/:id/essais`.
- Au premier essai, Telora crée dans le tenant du client une application Wazo « Telora - essais » : c'est elle qui tient l'appel, aucun téléphone n'est nécessaire du côté de l'appelant.
- Poste : `POST /calld/1.0/calls` vers la ligne SIP. Les renvois et le « ne pas déranger » réglés dans Wazo sont ignorés ; ceux réglés dans le téléphone peuvent encore refuser l'appel.
- Route : `POST /calld/1.0/applications/{uuid}/calls` vers le numéro, dans le contexte entrant du client.
- Un seul essai à la fois par client, gardé en mémoire : un redémarrage de Telora l'oublie, et Wazo raccroche seul à la durée maximale.
- Réservé à GC et aux partenaires. Chaque essai est inscrit au journal.

## Limites

- L'essai part de Wazo : il ne vérifie ni le trunk ni l'opérateur.
- Il suit la version publiée, pas le brouillon.
- Un renvoi vers l'extérieur part vraiment et peut être facturé.
- Une messagerie peut garder un message vide, et l'essai apparaît dans le journal d'appels du client.
- La personne qui décroche pendant un essai de route n'entend rien ; l'appel est coupé après quelques secondes.
- Écrit d'après les sources de Wazo et testé sur un faux Wazo (`backend/test/fake-calls.js`), pas encore sur un vrai.
