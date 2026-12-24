// Notes de version de Wazo traduites, rangées par texte d'origine. Un texte absent d'ici, ou modifié par
// Wazo depuis, s'affiche en anglais.
export const FR: Record<string, string> = Object.assign(Object.create(null), {
  // 26.12
  "wazo-webhookd no longer delivers webhooks to non-public or stack addresses. To keep such subscriptions, list their hosts in the new http_callback_allowed_hosts option.":
    "Les webhooks ne partent plus vers des adresses internes. Pour les garder, ajouter leurs hôtes dans l’option http_callback_allowed_hosts.",
  "wazo directory sources no longer include sub-tenant users. To keep them, set extra_search_params: {recurse: true} on the source.":
    "L’annuaire interne de Wazo ne montre plus les utilisateurs des sous-clients. Pour les garder, mettre extra_search_params: {recurse: true} sur la source.",
  "callbacks to non-public hosts are now refused for every subscription. Operators can allow specific local networks in the configuration":
    "Envois vers des adresses internes refusés pour tous les webhooks, sauf réseaux locaux autorisés dans la configuration.",
  "association endpoints are limited to the caller's tenants, and config generation sanitizes its input":
    "Un compte ne peut plus associer que des éléments de ses propres clients, et les valeurs sont nettoyées avant d’écrire la configuration.",
  "HA configuration input is now sanitized":
    "Les valeurs de la haute disponibilité sont nettoyées avant usage.",
  "the transferred leg is now recorded after an attended transfer, whether to a user or to a call group":
    "Après un transfert supervisé, la suite de l’appel est bien enregistrée, vers un utilisateur comme vers un groupe.",
  "recordings no longer sound frequency-shifted when the call is bridged to legs with different sample rates (e.g. G722, then opus)":
    "Le son des enregistrements n’est plus déformé quand l’appel change de codec (G722 puis Opus, par exemple).",
  "events keep being processed during res_pjsip reloads":
    "Les événements d’appel restent traités pendant un rechargement SIP.",
  "mobile pushes and PSTN fallback no longer query wazo-confd on every push. wazo-agid now sends the user's data in the push event":
    "Notifications mobiles et repli vers le réseau téléphonique plus rapides.",
  "directory lookups and contact listings for the wazo source are answered from a cache of users, so far fewer requests reach wazo-confd":
    "Recherches dans l’annuaire interne plus rapides, grâce à un cache des utilisateurs.",
  "GET /lines uses less memory":
    "La liste des lignes consomme moins de mémoire.",
  "listing a user's rooms no longer reads every room membership":
    "La liste des conversations d’un utilisateur est plus rapide.",
});
