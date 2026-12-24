// Réglages généraux en mémoire, lus par tout le backend sans attendre la base.
// AdminService les charge au démarrage et les met à jour à chaque enregistrement :
// un réglage s'applique donc tout de suite, sans redémarrer.
//
// Ordre de priorité : page Admin (table Setting), variable d'environnement, valeur d'origine.
// Ce fichier n'importe rien : les règles métier peuvent s'en servir sans boucle d'import.

const mem = new Map<string, unknown>();
export const stored = <T>(k: string): T | undefined => mem.get(k) as T | undefined;
export const remember = (k: string, v: unknown) => { mem.set(k, v); };
export const forget = (k: string) => { mem.delete(k); };
export const forgetAll = () => mem.clear();

// Valeurs d'origine des réglages simples.
export const DEF = {
  'auth.sessionHours': 12, 'auth.idleMinutes': 120, 'auth.maxFails': 5, 'auth.lockMinutes': 15, 'auth.inviteHours': 72,
  'clock.hour': 3, 'phones.reloadMinutes': 3,
  'calls.groupRing': 20, 'calls.queueMax': 2,
  'alerts.nightStart': 22, 'alerts.nightEnd': 6, 'alerts.longMinutes': 60,
  'load.limit': 80, 'load.callsPer100': 10, 'load.linkMbps': 0,
} as const;
export type NumKey = keyof typeof DEF;
export const num = (k: NumKey): number => stored<number>(k) ?? DEF[k];
export const MIN = 60_000;
export const HOUR = 60 * MIN;

// Codes lus ou changés dans Wazo et recopiés en dur dans les touches natives des Yealink.
export const knownCode = (k: 'vmusermsg' | 'pickupexten', def: string): string => stored<Record<string, string>>('codes.known')?.[k] ?? def;
