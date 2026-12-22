# Locaux (BETA) : le plan des bureaux d'un site

Fiche client, Postes > Plan des locaux, marqué BETA. But : retrouver un poste dans les bureaux du client pendant un support, et préparer l'installation à distance.

## Ce que fait l'écran

1. **Bâtiment** : on cherche l'adresse du site (Base Adresse Nationale), Telora trouve le bâtiment (Référentiel National des Bâtiments) et sa hauteur (BD TOPO de l'IGN). S'il y en a plusieurs, on choisit ; si rien n'est trouvé, on le désigne d'un clic sur la carte.
2. **Niveaux** : nombre de niveaux suggéré, à confirmer, puis niveaux occupés par le client.
3. **Plan d'évacuation** : une photo par niveau, posée en transparence sur le contour et calée à la souris (déplacement) et aux curseurs (rotation, taille, opacité).
4. **Pièces** : rectangles ou formes libres tracés sur le plan, renommés dans la colonne.
5. **Postes** : glissés depuis la liste sur le plan (ou clic sur le poste puis clic sur la carte). Leur état Wazo (enregistré, hors ligne, à provisionner) se lit en couleur, en 3D ou à plat. « Trouver un poste » va directement au bon niveau.

Chaque changement part dans l'historique du client (« Locaux (BETA) : … »).

## Données publiques : ce qui est fiable

Testé sur des immeubles de bureaux (Angers, Nantes) et un bâtiment d'activité (Mortagne-sur-Sèvre) :

| Donnée | Fiabilité | Usage |
|---|---|---|
| Adresse avec numéro vers bâtiment (RNB) | bonne | automatique |
| Contour du bâtiment | bonne | automatique |
| Hauteur (BD TOPO, mesurée à la gouttière) | bonne | automatique |
| Nombre d'étages (BD TOPO) | absent ou faux une fois sur deux | gardé seulement s'il colle à la hauteur (2,4 à 4,6 m par niveau), sinon hauteur / 3 ; à confirmer |
| Usage du bâtiment | peu fiable | affiché, jamais utilisé |

Ces services ne sont appelés qu'au choix du bâtiment, par le backend. Le résultat est enregistré dans la base : rien n'en dépend ensuite.

## Technique

- Backend : module `backend/src/locaux` (`geo.ts` pour les services publics, `plan.ts` pour le nettoyage des données, `locaux.service.ts`). Tables `SitePlan` et `PlanImage` (migration `0008_plans_locaux`, additive). Les photos sont en base (JPEG, PNG ou WebP reconnus à leurs premiers octets, 8 Mo au plus) : une migration de serveur n'oublie rien.
- Frontend : `frontend/components/locaux` avec MapLibre GL (carte, extrusions 3D) et Terra Draw (tracé des pièces). Fond de carte OpenFreeMap, sans clé ni limite. Chargé seulement à l'ouverture de l'onglet.
- CSP (`frontend/next.config.ts`) : `tiles.openfreemap.org` autorisé en `connect-src` et `img-src`, workers `blob:` pour MapLibre.
- Mentions obligatoires affichées sur la carte : OpenStreetMap (ODbL), RNB et BD TOPO (IGN, Licence Ouverte Etalab).

## Limites connues de la BETA

- Pas de redressement de perspective : la photo du plan doit être prise bien en face.
- Glisser-déposer des postes à la souris ; sur tablette, utiliser clic sur le poste puis clic sur la carte.
- Le site est celui des sites du client (`meta.sites`, rempli par Synapse) ou « Site principal ».
- Plus tard : le chef de projet fera le relevé dans Synapse (rapport, photos) et le plan arrivera dans Telora par la liaison.
