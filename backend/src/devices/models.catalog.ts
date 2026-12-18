// Catalogue UNIQUE des modèles de téléphones pris en charge (Yealink, Grandstream, Fanvil).
// Sert à deux usages : le menu « Modèle » de la préparation d'un poste, et la maquette des
// touches (nombre de touches, côtés, pages, écran) via phoneInfo(). Un DECT n'a pas de touche
// de ligne : ses collègues se mettent dans l'annuaire, pas en touches BLF.
// Valeurs usuelles des fiches constructeur : à confirmer sur un poste réel avant de s'y fier.
// Le libellé d'un poste dans Wazo est « <marque> <modèle> » (modelLabel) : phoneInfo() le relit ici.
//
// Rôle d'un modèle dans la chaîne de provisioning :
// - poste : un équipement, une ligne (cas général, y compris les Wi-Fi) ;
// - borne : la borne DECT qu'on provisionne (W70B, DM...), en monocellule comme en multicellule.
//   Une seule MAC pour Wazo et le RPS, plusieurs lignes (une par compte SIP, position 1..lines) ;
// - base : base radio d'un système multicellule (W80B, W90B, W75B). Elle dépend de son DM :
//   jamais provisionnée par Wazo ni envoyée au RPS ;
// - combine : combiné sans fil. Il s'appaire sur la borne, Telora ne le provisionne pas.

export type PhoneKind = 'filaire' | 'dect';
export type Role = 'poste' | 'borne' | 'base' | 'combine';
export type Vendor = 'yealink' | 'grandstream' | 'fanvil' | 'autre';
// sides : touches de part et d'autre de l'écran ; right : une seule colonne ; touch : grille tactile ;
// dect : combiné sans fil (aucune touche programmable, annuaire) ; none : pas de touche.
export type Layout = 'sides' | 'right' | 'touch' | 'dect' | 'none';
export type Screen = 'color' | 'mono' | 'touch' | 'none';
export type Brand = 'Yealink' | 'Grandstream' | 'Fanvil';
export type PhoneModel = {
  id: string; brand: Brand; model: string; kind: PhoneKind;
  layout: Layout; left: number; right: number; pages: number; screen: Screen; native: boolean;
  keys: number; // touches par page (left + right)
  role: Role;
  lines: number; // lignes que l'équipement porte (comptes SIP) : 1 sauf pour une borne
  bases?: number; // DECT Manager : bases radio qu'il gère (0 = borne monocellule)
  ipui?: boolean; // combinés enregistrables par leur IPUI depuis la configuration
};
export type PhoneInfo = { name: string; vendor: Vendor; layout: Layout; left: number; right: number; pages: number; screen: Screen; dect: boolean; native: boolean; known: boolean; role: Role; lines: number; bases: number; ipui: boolean };

type Shape = [layout: Layout, left: number, right: number, pages: number, screen: Screen];
const R = (n: number, pages = 1, screen: Screen = 'color'): Shape => ['right', 0, n, pages, screen];
const S = (l: number, r: number, pages: number, screen: Screen = 'color'): Shape => ['sides', l, r, pages, screen];
const T = (pages = 3): Shape => ['touch', 0, 0, pages, 'touch'];
const D: Shape = ['dect', 0, 0, 0, 'color'];

const m = (brand: Brand, model: string, kind: PhoneKind, [layout, left, right, pages, screen]: Shape, role: Role = 'poste', lines = 1): PhoneModel =>
  ({ id: `${brand}-${model}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'), brand, model, kind, layout, left, right, pages, screen, native: brand === 'Yealink' && kind !== 'dect', keys: left + right, role, lines });
// Bornes : nombre de comptes SIP d'après les greffons wazo-provd Yealink v85/v87 et les fiches constructeur.
const borne = (brand: Brand, model: string, lines: number, bases = 0, ipui = false) => ({ ...m(brand, model, 'dect', D, 'borne', lines), bases, ipui });
const base = (brand: Brand, model: string) => m(brand, model, 'dect', D, 'base', 0);
const combine = (brand: Brand, model: string) => m(brand, model, 'dect', D, 'combine', 0);

export const PHONE_MODELS: PhoneModel[] = [
  // Yealink filaires
  m('Yealink', 'T31P', 'filaire', R(2, 1, 'mono')), m('Yealink', 'T31G', 'filaire', R(2, 1, 'mono')),
  m('Yealink', 'T33P', 'filaire', R(4, 3)), m('Yealink', 'T33G', 'filaire', R(4, 3)), m('Yealink', 'T34W', 'filaire', R(4, 3)),
  m('Yealink', 'T41S', 'filaire', R(6, 2, 'mono')), m('Yealink', 'T42S', 'filaire', R(6, 2, 'mono')), m('Yealink', 'T43U', 'filaire', R(6, 2, 'mono')),
  m('Yealink', 'T46S', 'filaire', S(5, 5, 3)), m('Yealink', 'T46U', 'filaire', S(5, 5, 3)), m('Yealink', 'T48S', 'filaire', S(5, 5, 3)), m('Yealink', 'T48U', 'filaire', S(5, 5, 3)),
  m('Yealink', 'T53', 'filaire', S(5, 5, 3)), m('Yealink', 'T53W', 'filaire', S(5, 5, 3)), m('Yealink', 'T54W', 'filaire', S(5, 5, 3)),
  m('Yealink', 'T57W', 'filaire', T()), m('Yealink', 'T58A', 'filaire', T()), m('Yealink', 'T58W', 'filaire', T()),
  // Yealink T4U récents, puis gammes T7 et T8 (successeurs des T4 et T5)
  m('Yealink', 'T30P', 'filaire', R(1, 1, 'mono')), m('Yealink', 'T41U', 'filaire', R(6, 2, 'mono')), m('Yealink', 'T42U', 'filaire', R(6, 2, 'mono')),
  m('Yealink', 'T44U', 'filaire', R(8, 3)), m('Yealink', 'T44W', 'filaire', R(8, 3)),
  m('Yealink', 'T73U', 'filaire', R(4, 3)), m('Yealink', 'T73W', 'filaire', R(4, 3)), m('Yealink', 'T74U', 'filaire', S(5, 5, 3)), m('Yealink', 'T74W', 'filaire', S(5, 5, 3)),
  m('Yealink', 'T77U', 'filaire', T()), m('Yealink', 'T85W', 'filaire', T()), m('Yealink', 'T87W', 'filaire', T()), m('Yealink', 'T88W', 'filaire', T()), m('Yealink', 'T88V', 'filaire', T()),
  // Yealink DECT : bornes provisionnées (les packs W7xP et W5xP sont une borne et son combiné).
  // IPUI (handset.X.ipui + handset.X.reg.enable) : W70B, W75DM, W80DM, W90DM. Bases : W75DM 3, W80DM 30, W90DM 60.
  borne('Yealink', 'W70B', 10, 0, true), borne('Yealink', 'W73P', 10, 0, true), borne('Yealink', 'W76P', 10, 0, true), borne('Yealink', 'W78P', 10, 0, true), borne('Yealink', 'W79P', 10, 0, true),
  borne('Yealink', 'W60B', 8), borne('Yealink', 'W56P', 8), borne('Yealink', 'W53P', 8),
  borne('Yealink', 'W75DM', 20, 3, true), borne('Yealink', 'W80DM', 100, 30, true), borne('Yealink', 'W90 DM', 250, 60, true),
  // Yealink DECT : bases radio des systèmes multicellulaires, gérées par leur DM
  base('Yealink', 'W75B'), base('Yealink', 'W80B'), base('Yealink', 'W90B'),
  // Yealink DECT : combinés (appairés sur la borne)
  combine('Yealink', 'W73H'), combine('Yealink', 'W74H'), combine('Yealink', 'W56H'), combine('Yealink', 'W53H'), combine('Yealink', 'W57R'),
  combine('Yealink', 'W59R'), combine('Yealink', 'AX83H'), combine('Yealink', 'AX86R'),
  // Grandstream
  m('Grandstream', 'GRP2601P', 'filaire', R(2, 1, 'mono')), m('Grandstream', 'GRP2602P', 'filaire', R(4)), m('Grandstream', 'GRP2603P', 'filaire', R(6)), m('Grandstream', 'GRP2604P', 'filaire', R(10)),
  m('Grandstream', 'GRP2612P', 'filaire', R(4)), m('Grandstream', 'GRP2613', 'filaire', R(4)), m('Grandstream', 'GRP2614', 'filaire', S(4, 4, 3)), m('Grandstream', 'GRP2615', 'filaire', S(4, 4, 3)),
  m('Grandstream', 'GRP2616', 'filaire', S(4, 4, 3)), m('Grandstream', 'GXP1625', 'filaire', R(2, 1, 'mono')), m('Grandstream', 'GXP1630', 'filaire', R(3, 1, 'mono')),
  m('Grandstream', 'GXP2130', 'filaire', R(8)), m('Grandstream', 'GXP2135', 'filaire', R(8)), m('Grandstream', 'GXP2140', 'filaire', R(8)), m('Grandstream', 'GXP2160', 'filaire', R(8)),
  m('Grandstream', 'GRP2624', 'filaire', S(4, 4, 3)), m('Grandstream', 'GRP2634', 'filaire', S(4, 4, 3)), m('Grandstream', 'GRP2636', 'filaire', S(5, 5, 3)),
  m('Grandstream', 'GRP2650', 'filaire', T()), m('Grandstream', 'GRP2670', 'filaire', T()), m('Grandstream', 'GXP2170', 'filaire', R(12)),
  borne('Grandstream', 'DP750', 10), borne('Grandstream', 'DP752', 10), combine('Grandstream', 'DP722'), combine('Grandstream', 'DP725'), combine('Grandstream', 'DP730'),
  m('Grandstream', 'WP810', 'dect', D), m('Grandstream', 'WP816', 'dect', D), m('Grandstream', 'WP825', 'dect', D), m('Grandstream', 'WP826', 'dect', D),
  // Fanvil
  m('Fanvil', 'X1SP', 'filaire', R(3, 1, 'mono')), m('Fanvil', 'X3SP', 'filaire', R(6)), m('Fanvil', 'X3U', 'filaire', R(6)), m('Fanvil', 'X4U', 'filaire', S(5, 5, 2)),
  m('Fanvil', 'X5U', 'filaire', S(5, 5, 2)), m('Fanvil', 'X6U', 'filaire', T()), m('Fanvil', 'X7A', 'filaire', T()), m('Fanvil', 'H5W', 'filaire', R(4)),
  m('Fanvil', 'X210', 'filaire', S(5, 5, 4)), m('Fanvil', 'X301', 'filaire', R(2, 1, 'mono')), m('Fanvil', 'X303', 'filaire', R(4, 2)), m('Fanvil', 'X305', 'filaire', S(5, 5, 2)),
  m('Fanvil', 'X7', 'filaire', T()), m('Fanvil', 'X7C', 'filaire', T()), m('Fanvil', 'V62', 'filaire', R(2, 1, 'mono')), m('Fanvil', 'V64', 'filaire', R(6, 2)),
  m('Fanvil', 'V65', 'filaire', S(5, 5, 3)), m('Fanvil', 'V66', 'filaire', S(5, 5, 3)), m('Fanvil', 'V67', 'filaire', T()),
  m('Fanvil', 'W611W', 'dect', D), m('Fanvil', 'W710', 'dect', D), m('Fanvil', 'W712', 'dect', D), m('Fanvil', 'H2U', 'filaire', R(2, 1, 'mono')),
];

export const modelById = (id: unknown) => PHONE_MODELS.find((x) => x.id === id) ?? null;
export const modelLabel = (x: PhoneModel) => `${x.brand} ${x.model}`;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
// Du plus long au plus court : « T46S » doit passer avant « T46 », « W90 DM » avant « W90B », « W75DM » avant « W75B ».
const BY_LENGTH = [...PHONE_MODELS].sort((a, b) => norm(b.model).length - norm(a.model).length);
const GENERIC: Omit<PhoneInfo, 'name' | 'vendor'> = { layout: 'sides', left: 6, right: 6, pages: 3, screen: 'color', dect: false, native: false, known: false, role: 'poste', lines: 1, bases: 0, ipui: false };

// Modèle d'un poste d'après « marque modèle » lu dans Wazo (casse et espaces sans importance).
export function phoneInfo(label: string | null | undefined): PhoneInfo {
  const s = String(label ?? '').trim();
  const n = norm(s);
  const vendor: Vendor = /yealink/i.test(s) ? 'yealink' : /grandstream/i.test(s) ? 'grandstream' : /fanvil/i.test(s) ? 'fanvil' : 'autre';
  const f = BY_LENGTH.find((x) => (vendor === 'autre' || x.brand.toLowerCase() === vendor) && n.includes(norm(x.model)));
  if (!f) return { ...GENERIC, name: s || 'Poste de bureau', vendor };
  return { name: modelLabel(f), vendor: f.brand.toLowerCase() as Vendor, layout: f.layout, left: f.left, right: f.right, pages: f.pages, screen: f.screen, dect: f.kind === 'dect', native: f.native, known: true, role: f.role, lines: f.lines, bases: f.bases ?? 0, ipui: !!f.ipui };
}

// Modèle d'un équipement Wazo : marque et modèle vus par Wazo, sinon la description posée à la préparation.
export const deviceInfo = (d: { vendor?: string | null; model?: string | null; description?: string | null } | null | undefined): PhoneInfo =>
  phoneInfo(`${d?.vendor ?? ''} ${d?.model ?? ''}`.trim() || d?.description || '');
