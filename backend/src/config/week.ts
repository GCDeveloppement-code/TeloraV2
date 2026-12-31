// Semaine d'ouverture en minutes depuis minuit (24 h = 1440), du lundi au dimanche : la forme
// échangée avec l'espace client. La config, elle, compte en heures décimales.
export type Week = [number, number][][];
const NAMES = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
export const MAX_RANGES = 4;

export const toWeek = (days: number[][][]): Week => days.map((d) => d.map(([a, b]) => [Math.round(a * 60), b >= 23.98 ? 1440 : Math.round(b * 60)]));
const at = (m: number) => `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`;
export const dayText = (i: number, d: [number, number][]) => `${NAMES[i].toLowerCase()} ${d.length ? d.map(([a, b]) => `${at(a)} à ${at(b)}`).join(' et ') : 'fermé'}`;

// Une phrase pour le client si la semaine ne convient pas, sinon la semaine rangée.
export function checkWeek(v: number[][][]): string | Week {
  if (!v.some((d) => d.length)) return 'Gardez au moins un jour ouvert. Pour fermer quelques jours, prévoyez une fermeture.';
  const out: Week = [];
  for (const [i, d] of v.entries()) {
    const l = d.map(([a, b]): [number, number] => [a, b === 1439 ? 1440 : b]).sort((x, y) => x[0] - y[0]);
    if (l.length > MAX_RANGES) return `${NAMES[i]} : ${MAX_RANGES} plages au plus.`;
    if (l.some(([a, b]) => b <= a)) return `${NAMES[i]} : la fermeture doit être après l’ouverture.`;
    if (l.some(([a], j) => j > 0 && a < l[j - 1][1])) return `${NAMES[i]} : deux plages se chevauchent.`;
    out.push(l);
  }
  return out;
}
