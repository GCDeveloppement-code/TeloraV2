'use client';
// Ajouter un son ou remplacer son fichier : n'importe quel son ou vidéo, converti à l'envoi.
import { useState } from 'react';
import { Loader2, Music, Upload } from '@/components/icons';
import { Sheet } from '@/components/Sheet';
import { shrinkAudio } from '@/lib/shrink-audio';
import './sounds.css';

export interface Sent { id: string; from: string; dur: number }
const mo = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`);

export function SoundUpload({ cid, replace, file, onClose, onDone }: { cid: string; replace: string | null; file: string; onClose: () => void; onDone: (r: Sent) => Promise<void> }) {
  const [f, setF] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [auto, setAuto] = useState(true);
  const [kind, setKind] = useState('');
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState('');

  const pick = (x?: File | null) => {
    if (!x || busy) return;
    setF(x); setErr('');
    // Le nom du fichier sert de nom tant qu'on n'en a pas tapé un.
    if (auto) setName(x.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 60));
  };
  const send = async () => {
    if (!f) return setErr('Choisis un fichier');
    if (!replace && !name.trim()) return setErr('Donne un nom à ce son');
    if (!replace && !kind) return setErr('Choisis Annonce ou Musique d’attente');
    setBusy(true); setErr('');
    try {
      const body = await shrinkAudio(f);
      const url = replace ? `/api/clients/${cid}/sounds/${encodeURIComponent(replace)}?f=${encodeURIComponent(file)}` : `/api/clients/${cid}/sounds?kind=${kind}&name=${encodeURIComponent(name.trim())}`;
      const r = await fetch(url, { method: replace ? 'PUT' : 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body })
        .catch(() => { throw new Error('Le fichier n’est pas parti : vérifie ta connexion et qu’il est toujours au même endroit'); });
      if (r.status === 401) { window.location.href = '/login'; return; }
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) throw new Error(r.status === 413 ? 'Fichier trop lourd' : j?.message || `Envoi refusé par le serveur (${r.status})`);
      await onDone(j);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  return (
    <Sheet title={replace ? 'Remplacer le fichier' : 'Ajouter un son'} width={480} onClose={onClose}>
      <form className="sup" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label className={`supz ${over ? 'on' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]); }}>
          <input type="file" accept="audio/*,video/*,.wav,.mp3,.mp4,.m4a,.ogg,.opus,.flac,.wma,.amr,.aac" disabled={busy} aria-label="Fichier audio ou vidéo" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          {f ? <Music size={20} aria-hidden="true" /> : <Upload size={20} aria-hidden="true" />}
          <b>{f ? f.name : 'Choisir ou déposer un fichier'}</b>
          <small>{f ? mo(f.size) : 'MP3, MP4, WAV, M4A… 10 minutes au plus'}</small>
        </label>
        {!replace && <>
          <label className="fl"><span>Nom</span><input className="in" value={name} maxLength={60} disabled={busy} onChange={(e) => { setName(e.target.value); setAuto(!e.target.value); }} placeholder="Fermeture" /></label>
          <span className="seg" role="group" aria-label="Type de son">{[['ann', 'Annonce'], ['moh', 'Musique d’attente']].map(([k, l]) => <button type="button" key={k} className={kind === k ? 'on' : ''} aria-pressed={kind === k} disabled={busy} onClick={() => { setKind(k); setErr(''); }}>{l}</button>)}</span>
        </>}
        {err && <p className="hint err" role="alert">{err}</p>}
        <button className="btn pri" disabled={busy}>{busy ? <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={15} /></span> : <Upload size={15} />}{busy ? 'Conversion et envoi…' : 'Envoyer'}</button>
      </form>
    </Sheet>
  );
}
