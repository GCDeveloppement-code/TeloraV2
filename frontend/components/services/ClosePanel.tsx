'use client';
// Panneau « Fermer maintenant » : raccourcis, durée libre, date et heure de fin,
// destination des appels et annonce jouée. S'applique tout de suite, hors brouillon.
import { useMemo, useRef, useState } from 'react';
import { Lock, Volume2 } from '@/components/icons';
import { Help } from '@/components/Help';
import { useShown } from '@/components/Shown';
import { useFocusIn } from '@/lib/focus';
import './close-panel.css';

export type CloseVM = {
  destL: string;
  hasDest: boolean;
  defDest: string;
  toggle: () => void;
  go: (until: string, sound: string, dest: { t: string; id: string } | null) => void;
  msgs: { id: string; l: string }[];
  dests: { v: string; l: string; g: string }[];
};

const QUICK: [string, string][] = [['1h', '1 heure'], ['14', 'Jusqu’à 14 h'], ['dem', 'Demain matin'], ['man', 'Réouverture manuelle']];
const pad = (n: number) => String(n).padStart(2, '0');
const localNow = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function ClosePanel({ c }: { c: CloseVM }) {
  const [mode, setMode] = useState('14');
  const [h, setH] = useState('2');
  const [m, setM] = useState('0');
  const [at, setAt] = useState('');
  const [sound, setSound] = useState('');
  // Sans destination sur la branche « Fermé » du plan, on propose la messagerie s'il y en a une, sinon rien.
  const [dest, setDest] = useState(c.hasDest ? '' : c.defDest);
  const min = useMemo(localNow, []);
  const minutes = (Number(h) || 0) * 60 + (Number(m) || 0);
  const okT = mode === 'dur' ? minutes >= 1 && minutes <= 43200 : mode === 'date' ? !!at && at > min : true;
  const noDest = !c.hasDest && !dest;
  const ok = okT && !noDest;
  const until = mode === 'dur' ? `m:${minutes}` : mode === 'date' ? `at:${at}` : mode;
  const groups = Array.from(new Set(c.dests.map((d) => d.g)));
  const pickDest = (): { t: string; id: string } | null => { if (!dest) return null; const [t, id] = dest.split(':'); return { t, id: id ?? '' }; };

  const box = useRef<HTMLDivElement>(null);
  useShown(box);
  useFocusIn(box, true, false);

  return (
    <div ref={box} className="clp cp2" role="group" aria-label="Fermer maintenant">
      <div className="cp2h">
        <span className="cli"><Lock size={16} aria-hidden="true" /></span>
        <b>Fermer maintenant</b>
        <Help align="start" label="Comment fonctionne la fermeture" text="La fermeture s’applique tout de suite, sans passer par le brouillon. Les appels suivent la destination choisie, avec l’annonce choisie. Le client rouvre tout seul à l’heure de fin, ou à la main avec « Rouvrir maintenant »." />
      </div>

      <div className="cp2r">
        <span className="pk">Jusqu’à quand</span>
        <span className="seg" role="group" aria-label="Durée de la fermeture">
          {QUICK.map(([k, l]) => <button key={k} type="button" className={mode === k ? 'on' : ''} aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}
          <button type="button" className={mode === 'dur' ? 'on' : ''} aria-pressed={mode === 'dur'} onClick={() => setMode('dur')}>Durée libre</button>
          <button type="button" className={mode === 'date' ? 'on' : ''} aria-pressed={mode === 'date'} onClick={() => setMode('date')}>Date précise</button>
        </span>
      </div>

      {mode === 'dur' && (
        <div className="cp2r cp2in">
          <label className="cp2n"><input className="in mono" type="number" min={0} max={720} value={h} onChange={(e) => setH(e.target.value)} aria-label="Heures" /><span>h</span></label>
          <label className="cp2n"><input className="in mono" type="number" min={0} max={59} value={m} onChange={(e) => setM(e.target.value)} aria-label="Minutes" /><span>min</span></label>
        </div>
      )}
      {mode === 'date' && (
        <div className="cp2r cp2in">
          <input className="in mono" type="datetime-local" min={min} value={at} onChange={(e) => setAt(e.target.value)} aria-label="Date et heure de fin" />
          <Help align="start" label="Fuseau horaire" text="Heure de la France métropolitaine." />
        </div>
      )}

      <div className="cp2g">
        <label className="fl"><span>Où vont les appels</span>
          <select className="in" value={dest} onChange={(e) => setDest(e.target.value)}>
            {c.hasDest ? <option value="">Branche « Fermé » du plan : {c.destL}</option> : <option value="" disabled>Choisir une destination</option>}
            {groups.map((g) => <optgroup key={g} label={g}>{c.dests.filter((d) => d.g === g).map((d) => <option key={d.v} value={d.v}>{d.l}</option>)}</optgroup>)}
          </select>
        </label>
        <label className="fl"><span>Annonce jouée à l’appelant</span>
          <select className="in" value={sound} onChange={(e) => setSound(e.target.value)}>
            <option value="">Aucune annonce</option>
            {c.msgs.map((o) => <option key={o.id} value={o.id}>{o.l}</option>)}
          </select>
        </label>
      </div>
      {!c.msgs.length && <p className="cp2e"><Volume2 size={13} aria-hidden="true" />Aucune annonce enregistrée. Ajoute-en une dans l’onglet Sons.</p>}

      <div className="clf">
        {noDest && <span className="cp2e">Choisis une destination.</span>}
        <button type="button" className="btn" onClick={c.toggle}>Annuler</button>
        <button type="button" className="btn dang" disabled={!ok} onClick={() => c.go(until, sound, pickDest())}><Lock size={14} aria-hidden="true" />Fermer maintenant</button>
      </div>
    </div>
  );
}
