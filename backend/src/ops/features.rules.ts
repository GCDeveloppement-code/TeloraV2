import { BadRequestException } from '@nestjs/common';

// Fonctions de service d'un client (interception, conférences, parking,
// interphone, filtrage, standard, droits d'appel) : formulaire commun, vérifié
// ici type par type avant d'être traduit au format de wazo-confd 1.1.

export const KINDS = ['pick', 'conf', 'park', 'page', 'filt', 'sb', 'perm'] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_LABEL: Record<Kind, string> = {
  pick: 'Groupe d’interception', conf: 'Salle de conférence', park: 'Parking', page: 'Interphone',
  filt: 'Filtrage d’appels', sb: 'Standard', perm: 'Droit d’appel',
};

export interface FeatureInput {
  name: string;
  enabled?: boolean;
  ext?: string;            // numéro interne (conférence, parking) ou numéro d'interphone
  pin?: string;            // code d'accès (conférence) ou mot de passe (droit d'appel)
  adminPin?: string;
  max?: number;            // participants (conférence)
  record?: boolean;
  announce?: boolean;      // annonce des arrivées (conférence), du demandeur (interphone)
  moh?: string;            // musique d'attente (nom Wazo)
  slotsStart?: string; slotsEnd?: string; timeout?: number;
  duplex?: boolean;
  strategy?: string; source?: string;
  mode?: 'allow' | 'deny'; patterns?: string[];
  users?: string[];        // interceptions : qui intercepte ; interphone : qui annonce ; filtrage : assistants ; standard : opérateurs ; droits : personnes
  groups?: number[];       // interceptions : groupes qui interceptent ; droits : groupes (id)
  targets?: string[];      // interceptions : postes interceptables ; interphone : postes qui reçoivent ; filtrage : personne filtrée
  targetGroups?: number[];
  outcalls?: number[];     // droits d'appel : sorties concernées
}

// Stratégies de filtrage telles que Wazo les attend (avec tirets).
export const FILT_STRATEGIES: Record<string, string> = {
  'all-surrogates-then-all-recipients': 'Les assistants d’abord, puis la personne filtrée',
  'linear-surrogates-then-all-recipients': 'Les assistants un par un, puis la personne filtrée',
  'all-recipients-then-all-surrogates': 'La personne filtrée, puis tous les assistants',
  'all-recipients-then-linear-surrogates': 'La personne filtrée, puis les assistants un par un',
  all: 'Tout le monde sonne en même temps',
};
export const FILT_SOURCES: Record<string, string> = { all: 'Tous les appels', external: 'Appels de l’extérieur', internal: 'Appels internes' };
// Anciennes données (soulignés) lues comme les nouvelles.
export const strategyKey = (s: string) => String(s ?? '').replace(/_/g, '-');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIG = /^\d+$/;
const PATTERN = /^(?:_?\+?[0-9NXZ*#\-[\]]+[.!]?){1,40}$/;
const bad = (m: string) => new BadRequestException(m);
const uniq = <T>(l: T[] | undefined) => [...new Set(l ?? [])];

// Contrôle et normalise le formulaire ; lève une erreur lisible au premier problème.
export function checkFeature(kind: Kind, i: FeatureInput): FeatureInput {
  const name = String(i?.name ?? '').trim();
  if (!name) throw bad('Le nom est obligatoire');
  if (name.length > 128) throw bad('Nom trop long (128 caractères au plus)');
  if (/[\r\n;]/.test(name)) throw bad('Le nom contient un caractère interdit');
  const out: FeatureInput = { ...i, name, users: uniq(i.users), targets: uniq(i.targets), groups: uniq(i.groups), targetGroups: uniq(i.targetGroups), outcalls: uniq(i.outcalls) };
  for (const u of [...out.users!, ...out.targets!]) if (!UUID.test(u)) throw bad('Personne inconnue');
  for (const g of [...out.groups!, ...out.targetGroups!, ...out.outcalls!]) if (!Number.isInteger(g) || g < 1) throw bad('Élément inconnu');
  const digits = (v: string | undefined, what: string, max = 40, need = false) => {
    const s = String(v ?? '').trim();
    if (!s) { if (need) throw bad(`${what} obligatoire`); return ''; }
    if (!DIG.test(s) || s.length > max) throw bad(`${what} : chiffres uniquement`);
    return s;
  };
  switch (kind) {
    case 'pick':
      if (!out.users!.length && !out.groups!.length) throw bad('Choisis au moins une personne ou un groupe qui peut intercepter');
      if (!out.targets!.length && !out.targetGroups!.length) throw bad('Choisis au moins un poste ou un groupe interceptable');
      break;
    case 'conf':
      out.ext = digits(i.ext, 'Numéro de la salle', 10);
      out.pin = digits(i.pin, 'Code d’accès', 20);
      out.adminPin = digits(i.adminPin, 'Code animateur', 20);
      if (out.pin && out.adminPin && out.pin === out.adminPin) throw bad('Le code animateur doit être différent du code d’accès');
      if (i.max !== undefined && i.max !== null && (!Number.isInteger(i.max) || i.max < 0 || i.max > 500)) throw bad('Nombre de participants invalide');
      break;
    case 'park': {
      out.ext = digits(i.ext, 'Numéro du parking', 10, true);
      out.slotsStart = digits(i.slotsStart, 'Première place', 10, true);
      out.slotsEnd = digits(i.slotsEnd, 'Dernière place', 10, true);
      const a = Number(out.slotsStart), b = Number(out.slotsEnd);
      if (b < a) throw bad('La dernière place doit suivre la première');
      if (b - a > 99) throw bad('100 places au plus');
      if (a <= Number(out.ext) && Number(out.ext) <= b) throw bad('Le numéro du parking ne peut pas être une de ses places');
      if (i.timeout !== undefined && (!Number.isInteger(i.timeout) || i.timeout < 10 || i.timeout > 3600)) throw bad('Délai de retour : entre 10 et 3600 secondes');
      break;
    }
    case 'page':
      out.ext = digits(i.ext, 'Numéro de l’interphone', 10, true);
      if (!out.targets!.length) throw bad('Choisis au moins un poste qui reçoit l’annonce');
      break;
    case 'filt':
      if (!FILT_STRATEGIES[i.strategy ?? '']) throw bad('Ordre de sonnerie inconnu');
      if (!FILT_SOURCES[i.source ?? 'all']) throw bad('Type d’appels inconnu');
      out.source = i.source ?? 'all';
      if (out.targets!.length !== 1) throw bad('Choisis la personne dont les appels sont filtrés');
      if (!out.users!.length) throw bad('Choisis au moins un assistant');
      if (out.users!.includes(out.targets![0])) throw bad('La personne filtrée ne peut pas être son propre assistant');
      if (i.timeout !== undefined && i.timeout !== null && (!Number.isInteger(i.timeout) || i.timeout < 5 || i.timeout > 300)) throw bad('Délai : entre 5 et 300 secondes');
      break;
    case 'sb':
      if (!out.users!.length) throw bad('Choisis au moins une opératrice');
      if (i.timeout !== undefined && i.timeout !== null && (!Number.isInteger(i.timeout) || i.timeout < 1 || i.timeout > 3600)) throw bad('Délai invalide');
      break;
    case 'perm': {
      if (i.mode !== 'allow' && i.mode !== 'deny') throw bad('Choisis « Autorise » ou « Bloque »');
      const p = uniq((i.patterns ?? []).map((x) => String(x).trim().replace(/\s/g, '')).filter(Boolean));
      if (!p.length) throw bad('Ajoute au moins un numéro ou un motif');
      if (p.length > 50) throw bad('50 motifs au plus');
      for (const x of p) if (!PATTERN.test(x)) throw bad(`Motif invalide : ${x}`);
      out.patterns = p;
      if (i.pin && !/^[0-9#*]{1,40}$/.test(i.pin)) throw bad('Mot de passe : chiffres, # et * uniquement');
      if (!out.users!.length && !out.groups!.length && !out.outcalls!.length) throw bad('Choisis au moins une personne, un groupe ou une sortie');
      break;
    }
  }
  return out;
}

// Corps de création / modification Wazo pour la fiche elle-même (sans les membres).
export function wazoBody(kind: Kind, f: FeatureInput, cur: any = {}): any {
  const on = f.enabled !== false;
  switch (kind) {
    case 'pick': return { ...cur, name: f.name, enabled: on };
    case 'conf': return { ...cur, name: f.name, pin: f.pin || null, admin_pin: f.adminPin || null, max_users: f.max ?? 0, record: !!f.record,
      announce_join_leave: !!f.announce, announce_user_count: !!f.announce, music_on_hold: f.moh || null };
    case 'park': return { ...cur, name: f.name, slots_start: f.slotsStart, slots_end: f.slotsEnd, timeout: f.timeout ?? 45, music_on_hold: f.moh || null };
    case 'page': return { ...cur, name: f.name, number: f.ext, duplex: !!f.duplex, caller_notification: !!f.announce, ignore_forward: true, enabled: on };
    case 'filt': return { ...cur, name: f.name, strategy: f.strategy, source: f.source ?? 'all', surrogates_timeout: f.timeout ?? null, enabled: on };
    case 'sb': return { ...cur, name: f.name, timeout: f.timeout ?? null, queue_music_on_hold: f.moh || null };
    case 'perm': return { ...cur, name: f.name, mode: f.mode, extensions: f.patterns, password: f.pin || null, enabled: on };
  }
}

export const PATHS: Record<Kind, string> = {
  pick: '/confd/1.1/callpickups', conf: '/confd/1.1/conferences', park: '/confd/1.1/parkinglots', page: '/confd/1.1/pagings',
  filt: '/confd/1.1/callfilters', sb: '/confd/1.1/switchboards', perm: '/confd/1.1/callpermissions',
};
// Le standard est désigné par son uuid, le reste par un entier.
export const idOk = (kind: Kind, id: string) => (kind === 'sb' ? UUID.test(id) : /^\d{1,10}$/.test(id));

// Formulaire prérempli à partir d'un objet Wazo (pour la modification).
export function toForm(kind: Kind, w: any): FeatureInput & { id: string } {
  const uu = (l: any): string[] => (Array.isArray(l) ? l : Array.isArray(l?.users) ? l.users : []).map((u: any) => u.uuid ?? u.user?.uuid).filter(Boolean);
  const base = { id: String(kind === 'sb' ? w.uuid : w.id), name: w.name ?? w.label ?? '', enabled: w.enabled !== false };
  switch (kind) {
    case 'pick': return { ...base, users: uu(w.interceptors), groups: (w.interceptors?.groups ?? []).map((g: any) => g.id), targets: uu(w.targets), targetGroups: (w.targets?.groups ?? []).map((g: any) => g.id) };
    case 'conf': return { ...base, ext: w.extensions?.[0]?.exten ?? '', pin: w.pin ?? '', adminPin: w.admin_pin ?? '', max: w.max_users ?? 0, record: !!w.record, announce: !!w.announce_join_leave, moh: w.music_on_hold ?? '' };
    case 'park': return { ...base, ext: w.extensions?.[0]?.exten ?? '', slotsStart: String(w.slots_start ?? ''), slotsEnd: String(w.slots_end ?? ''), timeout: w.timeout ?? 45, moh: w.music_on_hold ?? '' };
    case 'page': return { ...base, ext: String(w.number ?? ''), duplex: !!w.duplex, announce: !!w.caller_notification, users: uu(w.callers), targets: uu(w.members) };
    case 'filt': return { ...base, strategy: strategyKey(w.strategy), source: w.source ?? 'all', timeout: w.surrogates_timeout ?? undefined, users: uu(w.surrogates), targets: uu(w.recipients) };
    case 'sb': return { ...base, timeout: w.timeout ?? undefined, moh: w.queue_music_on_hold ?? '', users: uu(w.members?.users ? w.members : w.user_members) };
    case 'perm': return { ...base, mode: w.mode === 'allow' ? 'allow' : 'deny', patterns: w.extensions ?? [], pin: w.password ?? '', users: uu(w.users), groups: (w.groups ?? []).map((g: any) => g.id), outcalls: (w.outcalls ?? []).map((o: any) => o.id) };
  }
}
