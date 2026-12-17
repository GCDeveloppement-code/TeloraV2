// Catalogue UNIQUE des modèles de téléphones pris en charge (Yealink, Grandstream, Fanvil).
// Sert à deux usages : le menu « Modèle » de la préparation d'un poste, et la maquette des
// touches (nombre de touches, côtés, pages, écran) via phoneInfo(). Un DECT n'a pas de touche
// de ligne : ses collègues se mettent dans l'annuaire, pas en touches BLF.
// Valeurs usuelles des fiches constructeur : à confirmer sur un poste réel avant de s'y fier.
// Le libellé d'un poste dans Wazo est « <marque> <modèle> » (modelLabel) : phoneInfo() le relit ici.

export type PhoneKind = 'filaire' | 'dect';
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
};
export type PhoneInfo = { name: string; vendor: Vendor; layout: Layout; left: number; right: number; pages: number; screen: Screen; dect: boolean; native: boolean; known: boolean };

type Shape = [layout: Layout, left: number, right: number, pages: number, screen: Screen];
const R = (n: number, pages = 1, screen: Screen = 'color'): Shape => ['right', 0, n, pages, screen];
const S = (l: number, r: number, pages: number, screen: Screen = 'color'): Shape => ['sides', l, r, pages, screen];
const T = (pages = 3): Shape => ['touch', 0, 0, pages, 'touch'];
const D: Shape = ['dect', 0, 0, 0, 'color'];

const m = (brand: Brand, model: string, kind: PhoneKind, [layout, left, right, pages, screen]: Shape): PhoneModel =>
  ({ id: `${brand}-${model}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'), brand, model, kind, layout, left, right, pages, screen, native: brand === 'Yealink' && kind !== 'dect', keys: left + right });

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
  // Yealink sans fil récents (DECT et Wi-Fi) : pas de touche programmable
  m('Yealink', 'W73H', 'dect', D), m('Yealink', 'W74H', 'dect', D), m('Yealink', 'W76P', 'dect', D), m('Yealink', 'W78P', 'dect', D), m('Yealink', 'W79P', 'dect', D),
  m('Yealink', 'W56H', 'dect', D), m('Yealink', 'W53H', 'dect', D), m('Yealink', 'AX83H', 'dect', D), m('Yealink', 'AX86R', 'dect', D),
  // Yealink sans fil (DECT) : base ou combiné
  m('Yealink', 'W70B', 'dect', D), m('Yealink', 'W73P', 'dect', D), m('Yealink', 'W56P', 'dect', D), m('Yealink', 'W57R', 'dect', D),
  m('Yealink', 'W59R', 'dect', D), m('Yealink', 'W53P', 'dect', D), m('Yealink', 'W80B', 'dect', D), m('Yealink', 'W90 DM', 'dect', D), m('Yealink', 'W90B', 'dect', D),
  // Grandstream
  m('Grandstream', 'GRP2601P', 'filaire', R(2, 1, 'mono')), m('Grandstream', 'GRP2602P', 'filaire', R(4)), m('Grandstream', 'GRP2603P', 'filaire', R(6)), m('Grandstream', 'GRP2604P', 'filaire', R(10)),
  m('Grandstream', 'GRP2612P', 'filaire', R(4)), m('Grandstream', 'GRP2613', 'filaire', R(4)), m('Grandstream', 'GRP2614', 'filaire', S(4, 4, 3)), m('Grandstream', 'GRP2615', 'filaire', S(4, 4, 3)),
  m('Grandstream', 'GRP2616', 'filaire', S(4, 4, 3)), m('Grandstream', 'GXP1625', 'filaire', R(2, 1, 'mono')), m('Grandstream', 'GXP1630', 'filaire', R(3, 1, 'mono')),
  m('Grandstream', 'GXP2130', 'filaire', R(8)), m('Grandstream', 'GXP2135', 'filaire', R(8)), m('Grandstream', 'GXP2140', 'filaire', R(8)), m('Grandstream', 'GXP2160', 'filaire', R(8)),
  m('Grandstream', 'GRP2624', 'filaire', S(4, 4, 3)), m('Grandstream', 'GRP2634', 'filaire', S(4, 4, 3)), m('Grandstream', 'GRP2636', 'filaire', S(5, 5, 3)),
  m('Grandstream', 'GRP2650', 'filaire', T()), m('Grandstream', 'GRP2670', 'filaire', T()), m('Grandstream', 'GXP2170', 'filaire', R(12)),
  m('Grandstream', 'DP750', 'dect', D), m('Grandstream', 'DP752', 'dect', D), m('Grandstream', 'DP722', 'dect', D), m('Grandstream', 'DP725', 'dect', D), m('Grandstream', 'DP730', 'dect', D),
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
// Du plus long au plus court : « T46S » doit passer avant « T46 », « W90 DM » avant « W90B ».
const BY_LENGTH = [...PHONE_MODELS].sort((a, b) => norm(b.model).length - norm(a.model).length);
const GENERIC: Omit<PhoneInfo, 'name' | 'vendor'> = { layout: 'sides', left: 6, right: 6, pages: 3, screen: 'color', dect: false, native: false, known: false };

// Modèle d'un poste d'après « marque modèle » lu dans Wazo (casse et espaces sans importance).
export function phoneInfo(label: string | null | undefined): PhoneInfo {
  const s = String(label ?? '').trim();
  const n = norm(s);
  const vendor: Vendor = /yealink/i.test(s) ? 'yealink' : /grandstream/i.test(s) ? 'grandstream' : /fanvil/i.test(s) ? 'fanvil' : 'autre';
  const f = BY_LENGTH.find((x) => (vendor === 'autre' || x.brand.toLowerCase() === vendor) && n.includes(norm(x.model)));
  if (!f) return { ...GENERIC, name: s || 'Poste de bureau', vendor };
  return { name: modelLabel(f), vendor: f.brand.toLowerCase() as Vendor, layout: f.layout, left: f.left, right: f.right, pages: f.pages, screen: f.screen, dect: f.kind === 'dect', native: f.native, known: true };
}
