// Affichage choisi par la personne : design, icônes, lecture et confort. Il suit son compte
// (colonne User.display) et vit aussi dans un cookie, lu par le serveur : la page arrive
// directement avec le bon affichage. Mêmes listes que DisplayDto (backend/src/auth/dto.ts).
export const SKINS = [['braise', 'Braise'], ['couleurs', 'Couleurs'], ['contraste', 'Contraste'], ['classique', 'Classique'],
  ['ocean', 'Océan'], ['lagon', 'Lagon'], ['foret', 'Forêt'], ['amethyste', 'Améthyste'], ['pivoine', 'Pivoine'], ['ambre', 'Ambre'], ['aurore', 'Aurore'], ['ardoise', 'Ardoise']] as const;
// Designs à part, avec leur propre style. Tous les autres sont des ambiances : même style que Braise, autres couleurs (ambiances.css).
const OWN: readonly string[] = ['couleurs', 'contraste', 'classique'];
export const isAmb = (s: Skin) => !OWN.includes(s);
export const ICOS = [['pastilles', 'Pastilles'], ['relief', 'Relief'], ['pleines', 'Pleines'], ['lucide', 'Lucide']] as const;
export const MODES = [['jour', 'Jour'], ['nuit', 'Nuit'], ['auto', 'Comme l’ordinateur']] as const;
export const TXTS = [[100, 'Normal'], [112, 'Grand'], [125, 'Très grand']] as const;
export const FONTS = [['std', 'Standard'], ['lisible', 'Très lisible']] as const;
export const FLAGS = ['hc', 'air', 'under', 'calm', 'grand', 'noico'] as const;

export type Skin = (typeof SKINS)[number][0];
export type Ico = (typeof ICOS)[number][0];
export type Flag = (typeof FLAGS)[number];
export type Display = { skin: Skin; ico: Ico; mode: (typeof MODES)[number][0]; txt: (typeof TXTS)[number][0]; font: (typeof FONTS)[number][0] } & Record<Flag, boolean>;
export type Initial = { d: Display; night: boolean; known: boolean };

export const DISPLAY0: Display = { skin: 'braise', ico: 'pastilles', mode: 'nuit', txt: 100, font: 'std', hc: false, air: false, under: false, calm: false, grand: false, noico: false };
export const DISPLAY_COOKIE = 'telora-affichage';
const OLD_COOKIE = 'telora-theme'; // jour ou nuit, avant la page Affichage

const has = (l: readonly (readonly [unknown, string])[], v: unknown) => l.some((x) => x[0] === v);
export function isDisplay(v: any): v is Display {
  return !!v && has(SKINS, v.skin) && has(ICOS, v.ico) && has(MODES, v.mode) && has(TXTS, v.txt) && has(FONTS, v.font) && FLAGS.every((f) => typeof v[f] === 'boolean');
}

// braise.pastilles.nuit.100.std.hc-calm.night : le dernier mot dit au serveur quoi rendre quand le mode suit l'ordinateur.
export const writeDisplay = (d: Display, night: boolean) => [d.skin, d.ico, d.mode, d.txt, d.font, FLAGS.filter((f) => d[f]).join('-'), night ? 'night' : 'day'].join('.');
export function readDisplay(get: (name: string) => string | undefined): Initial {
  const [skin, ico, mode, txt, font, flags = '', n] = (get(DISPLAY_COOKIE) ?? '').split('.');
  const on = flags.split('-');
  const d = { skin, ico, mode, txt: Number(txt), font, ...Object.fromEntries(FLAGS.map((f) => [f, on.includes(f)])) };
  if (isDisplay(d)) return { d, night: n !== 'day', known: true };
  const day = get(OLD_COOKIE)?.startsWith('day');
  return { d: { ...DISPLAY0, mode: day ? 'jour' : 'nuit' }, night: !day, known: false };
}

// Taille du texte : l'application est agrandie d'un bloc (zoom). Ce qui se place d'après l'écran (fenêtres, glisser) divise par ce facteur.
export const zoomOf = (el: Element | null | undefined) => Number((el?.closest('.app') as HTMLElement | null)?.style.getPropertyValue('--z')) || 1;

export const displayCls = (d: Display) => ['sk', `sk-${d.skin}`, isAmb(d.skin) && 'sk-amb', `ico-${d.ico}`, d.hc && 'a-hc', d.air && 'a-air', d.under && 'a-under', d.calm && 'no-anim a-calm', d.grand && 'a-grand', d.noico && 'a-noico', d.font === 'lisible' && 'a-font', d.txt > 100 && 'a-txt'].filter(Boolean).join(' ');
