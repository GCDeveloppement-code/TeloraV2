// Thème lu par le serveur (cookie) et écrit par le navigateur : même format des deux côtés.
export type Pal = 'amber' | 'ruby' | 'lagoon';
export const THEME_COOKIE = 'telora-theme';
export function parseTheme(v: string | undefined): { night: boolean; pal: Pal } | null {
  const m = /^(night|day)\.(amber|ruby|lagoon)$/.exec(v ?? '');
  return m ? { night: m[1] === 'night', pal: m[2] as Pal } : null;
}
