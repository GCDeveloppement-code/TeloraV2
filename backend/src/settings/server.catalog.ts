// Réglages du serveur Asterisk ouverts dans la page Admin (sections générales de wazo-confd).
// Fonctions pures, testées à part (test/admin.test.js).
//
// Wazo remplace toute la section à chaque écriture : Telora relit, applique seulement les
// changements demandés et renvoie le tout. Les paramètres inconnus sont acceptés (rien ne
// bloque un cas pointu), sauf ceux qui lancent une commande ou ouvrent des appels sortants.

export type OptT = 'int' | 'yn' | 'sel' | 'text' | 'dtmf';
export interface Opt { k: string; l: string; t: OptT; unit?: string; min?: number; max?: number; o?: [string, string][]; d?: string; q?: string }
export interface Section { k: string; l: string; path: string; q?: string; max: number; opts: Opt[] }
const i = (k: string, l: string, min: number, max: number, d?: string, unit?: string, q?: string): Opt => ({ k, l, t: 'int', min, max, d, unit, q });
const y = (k: string, l: string, d?: string, q?: string): Opt => ({ k, l, t: 'yn', d, q });
const s = (k: string, l: string, d?: string, q?: string): Opt => ({ k, l, t: 'text', d, q });
const c = (k: string, l: string, d?: string, q?: string): Opt => ({ k, l, t: 'dtmf', d, q });

export const SECTIONS: Section[] = [
  { k: 'transferts', l: 'Transferts et interception', path: 'features/general', max: 255, opts: [
    i('atxfernoanswertimeout', 'Transfert supervisé : sans réponse après', 1, 300, '15', 's'), i('transferdigittimeout', 'Temps pour composer le numéro du transfert', 1, 60, '5', 's'),
    y('atxferdropcall', 'Raccrocher l’appel si le transfert échoue', 'no'), i('atxfercallbackretries', 'Rappels de celui qui transfère', 0, 10, '2'), i('atxferloopdelay', 'Attente entre deux rappels', 0, 120, '10', 's'),
    i('featuredigittimeout', 'Délai entre deux touches d’un code', 200, 10000, '1500', 'ms'), c('pickupexten', 'Code d’interception de groupe', '*8', 'Les touches natives Yealink prennent le nouveau code quand elles sont réenregistrées.')] },
  { k: 'encours', l: 'Codes pendant un appel', path: 'features/featuremap', max: 255, opts: [
    c('blindxfer', 'Transfert aveugle', '*1'), c('atxfer', 'Transfert supervisé', '*2'), c('disconnect', 'Raccrocher', '*0'), c('automixmon', 'Enregistrer')] },
  { k: 'voix', l: 'Flux de voix (RTP)', path: 'rtp/general', max: 1000, q: 'Les ports doivent être ouverts dans le pare-feu du serveur, sinon les appels sont muets.', opts: [
    i('rtpstart', 'Premier port', 1024, 65535, '10000'), i('rtpend', 'Dernier port', 1024, 65535, '20000'),
    { k: 'strictrtp', l: 'Protection contre l’injection de voix', t: 'sel', o: [['yes', 'Oui'], ['no', 'Non'], ['seqno', 'Par numéro de séquence']] }, y('icesupport', 'ICE'), s('stunaddr', 'Serveur STUN'), i('dtmftimeout', 'Fin d’une touche après', 100, 100000, undefined, 'échantillons')] },
  { k: 'messagerie', l: 'Messagerie vocale', path: 'voicemail/general', max: 1000, opts: [
    i('maxsecs', 'Durée maximale d’un message', 0, 3600, '0', 's', '0 : pas de limite'), i('minsecs', 'Durée minimale d’un message', 0, 60, '0', 's'), i('maxmsg', 'Messages par dossier', 1, 9999, '100'),
    i('maxsilence', 'Fin après un silence de', 0, 120, '15', 's'), i('silencethreshold', 'Seuil de silence', 0, 32767, '256'), i('maxgreet', 'Durée maximale de l’annonce', 0, 600, '0', 's', '0 : pas de limite'),
    i('maxlogins', 'Essais du mot de passe', 1, 10, '3'), y('review', 'Réécouter avant d’envoyer', 'yes'), y('envelope', 'Annoncer la date du message', 'yes'), y('saycid', 'Annoncer le numéro de l’appelant', 'no'),
    y('sayduration', 'Annoncer la durée', 'yes'), y('forcename', 'Demander le nom au premier accès', 'no'), y('forcegreetings', 'Demander l’annonce au premier accès', 'no'), y('tempgreetwarn', 'Rappeler l’annonce temporaire', 'yes'),
    y('attach', 'Joindre le son aux e-mails', 'yes'), s('serveremail', 'Expéditeur des e-mails', 'wazo'), s('fromstring', 'Nom de l’expéditeur', 'Wazo PBX'), s('emailsubject', 'Objet de l’e-mail', 'Messagerie Wazo', 'Variables : ${VM_NAME}, ${VM_CALLERID}, ${VM_DUR}, ${VM_DATE}, ${VM_MSGNUM}, ${VM_MAILBOX}'),
    s('emailbody', 'Texte de l’e-mail', undefined, '\\n va à la ligne. Mêmes variables que l’objet.'), s('emaildateformat', 'Format de la date', '%Y-%m-%d à %H:%M:%S')] },
  { k: 'files', l: 'Files d’attente', path: 'queues/general', max: 1000, opts: [
    y('persistentmembers', 'Garder les agents après un redémarrage'), y('autofill', 'Servir plusieurs appels en même temps'), y('shared_lastcall', 'Repos commun à toutes les files'), y('updatecdr', 'Noter l’agent dans le journal d’appels')] },
  { k: 'conferences', l: 'Conférences : la salle', path: 'confbridge/wazo_default_bridge', max: 1000, opts: [
    i('max_members', 'Participants au plus', 0, 1000, undefined, undefined, '0 : pas de limite'), i('internal_sample_rate', 'Échantillonnage', 0, 192000, undefined, 'Hz'), i('mixing_interval', 'Intervalle de mixage', 10, 80, undefined, 'ms')] },
  { k: 'participants', l: 'Conférences : les participants', path: 'confbridge/wazo_default_user', max: 1000, opts: [
    y('dsp_drop_silence', 'Couper les silences', 'yes'), y('talk_detection_events', 'Détecter qui parle', 'yes'), y('denoise', 'Réduction de bruit'), y('jitterbuffer', 'Tampon de gigue'), y('announce_join_leave', 'Annoncer les entrées et sorties'), y('quiet', 'Aucune annonce')] },
  { k: 'sip', l: 'SIP : général', path: 'pjsip/global', max: 1000, opts: [
    s('user_agent', 'Nom annoncé', 'Wazo PBX'), i('max_forwards', 'Relais au plus (Max-Forwards)', 1, 255), i('keep_alive_interval', 'Maintien des connexions TCP et TLS', 0, 3600, undefined, 's'),
    i('max_initial_qualify_time', 'Étaler les tests des postes au démarrage sur', 0, 3600, undefined, 's'), i('unidentified_request_count', 'Demandes inconnues avant alerte', 0, 1000), i('unidentified_request_period', 'Fenêtre de comptage', 1, 3600, undefined, 's'), s('default_realm', 'Domaine d’authentification')] },
  { k: 'sipsys', l: 'SIP : moteur', path: 'pjsip/system', max: 1000, q: 'Pris en compte au redémarrage d’Asterisk.', opts: [
    i('timer_t1', 'Minuterie T1', 100, 10000, undefined, 'ms'), i('timer_b', 'Minuterie B', 1000, 120000, undefined, 'ms'), y('compact_headers', 'En-têtes compacts'), i('threadpool_max_size', 'Fils d’exécution au plus', 0, 1000), y('disable_tcp_switch', 'Rester en UDP pour les longs messages')] },
];
export const sectionOf = (k: string) => SECTIONS.find((x) => x.k === k);

// Paramètres montrés mais jamais modifiables ici : commandes du système, sorties d'appel,
// enregistrement (annonce obligatoire, réglé par client) et parking (géré par Wazo).
const LOCKED: [RegExp, string][] = [
  [/^(extern\w*|mailcmd|\w*command\w*)$/i, 'lance une commande sur le serveur'], [/^(imap|odbc|smdi)/i, 'stockage géré par Wazo'],
  [/^(dialout|callback|exitcontext|context|default_outbound_endpoint|endpoint_identifier_order)$/i, 'pourrait ouvrir des appels sortants'],
  [/^record_/i, 'l’enregistrement se règle chez le client, avec son annonce'], [/^(admin|template|type)$/i, 'géré par Wazo'],
  [/^(comebacktoorigin|courtesytone|findslot|parked\w+|parkext|parkinghints|parkingtime|parkpos)$/i, 'réglé dans Parking, chez le client'],
];
export const lockedWhy = (k: string): string | null => LOCKED.find(([r]) => r.test(k))?.[1] ?? null;
const KEY = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

export function checkOpt(sec: Section, k: string, raw: unknown): string {
  const o = sec.opts.find((x) => x.k === k); const l = o?.l ?? k; const v = String(raw ?? '').trim();
  if (!KEY.test(k)) throw new Error(`Paramètre « ${k.slice(0, 40)} » : lettres, chiffres, tiret et souligné seulement`);
  const why = lockedWhy(k); if (why) throw new Error(`${k} : verrouillé (${why})`);
  // eslint-disable-next-line no-control-regex
  if (!v || v.length > sec.max || /[\x00-\x1f\x7f]/.test(v)) throw new Error(`${l} : 1 à ${sec.max} caractères attendus, sans retour à la ligne`);
  if (v.includes(';')) throw new Error(`${l} : le point-virgule coupe la ligne dans Asterisk`);
  // ${SHELL(...)} lancerait une commande : seules les variables simples de messagerie passent.
  if (/\$[[{]/.test(v.replace(/\$\{VM_[A-Z]+\}/g, ''))) throw new Error(`${l} : seules les variables \${VM_…} sont acceptées`);
  if (!o) return v;
  if (o.t === 'int' && (!/^\d{1,6}$/.test(v) || Number(v) < o.min! || Number(v) > o.max!)) throw new Error(`${l} : nombre de ${o.min} à ${o.max} attendu`);
  if (o.t === 'yn' && v !== 'yes' && v !== 'no') throw new Error(`${l} : oui ou non attendu`);
  if (o.t === 'sel' && !o.o!.some(([x]) => x === v)) throw new Error(`${l} : choix inconnu`);
  if (o.t === 'dtmf' && !/^[*#0-9]{1,5}$/.test(v)) throw new Error(`${l} : 1 à 5 touches du clavier attendues`);
  return v;
}

// Cohérence de la section complète, après application des changements.
export function checkSection(sec: Section, v: Record<string, string>) {
  if (sec.k === 'voix') {
    const a = Number(v.rtpstart ?? 10000), b = Number(v.rtpend ?? 20000);
    if (b - a < 100) throw new Error('Flux de voix : le dernier port doit dépasser le premier d’au moins 100');
  }
  if (sec.k === 'encours') {
    const seen = new Map<string, string>();
    for (const [k, x] of Object.entries(v)) { const l = sec.opts.find((o) => o.k === k)?.l ?? k; if (seen.has(x)) throw new Error(`Le code ${x} sert déjà à « ${seen.get(x)} »`); seen.set(x, l); }
  }
}

// ---------- codes de service (extensions/features) ----------
// Un code suivi d'autre chose est un motif : « _*21. » = *21 puis un numéro.
export function splitExten(exten: string): { code: string; rest: string } {
  const m = /^_?([*#0-9]*)(.*)$/.exec(String(exten ?? '')); return { code: m?.[1] ?? '', rest: m?.[2] ?? '' };
}
export function joinExten(code: string, rest: string) {
  if (!/^[*#][0-9*#]{0,7}[0-9]$/.test(code)) throw new Error('Code : * ou #, puis 1 à 8 touches, un chiffre à la fin');
  return rest ? `_${code}${rest}` : code;
}
