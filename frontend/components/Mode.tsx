// Badge commun : ce qui part dans le brouillon (à publier) ou ce qui s'applique
// tout de suite dans Wazo. Même badge partout dans Telora.
import { PenLine, Zap } from '@/components/icons';

export type ModeK = 'd' | 'i';
const T: Record<ModeK, { l: string; t: string }> = {
  d: { l: 'Brouillon', t: 'Brouillon : rien ne change chez Wazo avant « Publier ».' },
  i: { l: 'Immédiat', t: 'Immédiat : s’applique tout de suite dans Wazo, sans brouillon.' },
};
export function Mode({ k, short }: { k: ModeK; short?: boolean }) {
  const I = k === 'd' ? PenLine : Zap;
  return short
    ? <span className={`mode m-${k} msh`} title={T[k].t} role="img" aria-label={T[k].l}><I size={11} strokeWidth={2.4} aria-hidden="true" /></span>
    : <span className={`mode m-${k}`} title={T[k].t}><I size={12} strokeWidth={2.4} aria-hidden="true" />{T[k].l}</span>;
}
