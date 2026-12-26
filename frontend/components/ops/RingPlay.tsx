'use client';
// Écoute d'une sonnerie Telora dans le navigateur (le fichier même que reçoit le poste).
import { useEffect, useRef, useState } from 'react';
import { Play, Square } from '@/components/icons';

export function RingPlay({ file }: { file: string }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [on, setOn] = useState(false);
  const stop = () => { audio.current?.pause(); audio.current = null; setOn(false); };
  useEffect(() => stop, [file]);
  if (!file.startsWith('Telora-')) return null;
  const play = () => {
    const a = new Audio(`/sonneries/${file}`); audio.current = a; setOn(true);
    a.onended = stop; a.play().catch(() => { if (audio.current === a) stop(); });
  };
  return <button type="button" className="btn sm2" onClick={on ? stop : play}>{on ? <Square size={14} /> : <Play size={14} />}{on ? 'Arrêter' : 'Écouter'}</button>;
}
