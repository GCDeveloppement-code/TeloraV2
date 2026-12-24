# Affichage : design, icônes et accessibilité

Page `/affichage`, ouverte depuis le nom de la personne en bas du menu, ou par Ctrl K.
Avant la connexion, le bouton « Affichage et accessibilité » donne les aides à la lecture.

- Choix : design (Braise, Couleurs, Contraste, Classique, Océan, Lagon, Forêt, Améthyste,
  Pivoine, Ambre, Aurore, Ardoise), jour ou nuit, icônes
  (Pastilles, Relief, Pleines, Lucide), taille et police du texte, contraste renforcé,
  texte espacé, liens soulignés, sans animation, grands boutons, sans icône près du texte.
- Rangement : colonne `User.display` (`PUT /auth/display`, chacun ne change que le sien)
  et cookie `telora-affichage`, lu par le serveur pour afficher la page directement
  comme il faut. À la connexion, le compte l'emporte sur le cookie.
- Listes de choix : `frontend/lib/display.ts` et `DisplayDto` (`backend/src/auth/dto.ts`),
  à garder identiques.
- Règle : d'un design à l'autre, seuls les couleurs et le style changent. La disposition
  ne bouge pas (contrôlé par `tests/e2e/test_ui.py`).
- Ambiances : Braise et les huit suivantes partagent un même style (`.sk-amb` dans
  `designs.css`) et ne changent que leurs couleurs (`ambiances.css`). Pour en ajouter une :
  un bloc de couleurs, son nom dans les deux listes. Le parcours contrôle les contrastes.
- Texte agrandi : toute l'application est agrandie (`zoom`). Ce qui se place d'après
  l'écran (fenêtres, glisser) divise par `zoomOf()`.

## Icônes

Toujours importer depuis `@/components/icons`, jamais depuis `lucide-react`.
Pastilles et Pleines : Phosphor Icons (MIT). Relief : Fluent UI System Icons (MIT,
Microsoft), chargé seulement si on le choisit. Lucide (ISC).
