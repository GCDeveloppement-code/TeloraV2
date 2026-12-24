'use client';
import { useState } from 'react';
import { Plus, Search } from '@/components/icons';

type Out = { who: string; add: () => void; s: { cls: string; start: any; end: any } };
const plain = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const MAX = 12;

// Personnes à ajouter à un groupe ou une file. Au-delà de douze, une recherche évite le mur de noms.
export function MemOut({ list }: { list: Out[] }) {
  const [q, setQ] = useState('');
  const found = q.trim() ? list.filter((m) => plain(m.who).includes(plain(q.trim()))) : list;
  const shown = found.slice(0, MAX);
  return (
    <>
      {list.length > MAX && <label className="srch mo-q"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Chercher parmi ${list.length} personnes`} aria-label="Chercher une personne à ajouter" /></label>}
      {shown.map((m) => <button key={list.indexOf(m)} className={`chip add drg ${m.s.cls}`} draggable onDragStart={m.s.start} onDragEnd={m.s.end} onClick={m.add}><Plus size={12} />{m.who}</button>)}
      {found.length > MAX && <span className="mute">et {found.length - MAX} autres</span>}
      {!found.length && q.trim() !== '' && <span className="mute" role="status">Personne à ce nom.</span>}
    </>
  );
}
