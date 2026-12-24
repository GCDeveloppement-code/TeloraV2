'use client';
// Messages d'une boîte vocale (personnelle ou de groupe) : écouter, télécharger, supprimer.
import { useCallback, useEffect, useState } from 'react';
import { Download, Pause, Play, Trash2, Voicemail } from '@/components/icons';
import { Help } from '@/components/Help';
import { api } from '@/lib/api';
import './close-panel.css';

type Msg = { id: string; folder: string; folderName: string; from: string; at: string | null; duration: number };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }) : '');
const dur = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function VmMessages({ cid, vm }: { cid: string; vm: number }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [err, setErr] = useState('');
  const [playing, setPlaying] = useState('');
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const base = `/api/clients/${cid}/voicemails/${vm}/messages`;
  const key = (m: Msg) => `${m.folder}/${m.id}`;

  const load = useCallback(() => {
    setErr('');
    api<{ messages: Msg[] }>(`/clients/${cid}/voicemails/${vm}/messages`).then((r) => setMsgs(r.messages)).catch((e) => { setMsgs([]); setErr(e.message); });
  }, [cid, vm]);
  useEffect(() => { setMsgs(null); load(); }, [load]);
  useEffect(() => () => { audio?.pause(); }, [audio]);

  const play = (m: Msg) => {
    audio?.pause();
    if (playing === key(m)) { setPlaying(''); return; }
    const a = new Audio(`${base}/${m.folder}/${m.id}/audio`);
    a.onended = () => setPlaying('');
    a.onerror = () => { setPlaying(''); setErr('Lecture impossible'); };
    setAudio(a); setPlaying(key(m)); a.play().catch(() => setPlaying(''));
  };
  const del = (m: Msg) => api(`/clients/${cid}/voicemails/${vm}/messages/${m.folder}/${m.id}`, { method: 'DELETE' }).then(load).catch((e) => setErr(e.message));

  return (
    <section className="eds">
      <h3 aria-level={2}><Voicemail size={15} aria-hidden="true" />Messages reçus
        <Help align="start" label="À propos des messages" text="Ce sont les messages laissés dans cette boîte. Depuis un poste, compose *98 puis le numéro de la boîte et son mot de passe." /></h3>
      {msgs === null && <p className="mute">Chargement…</p>}
      {msgs?.length === 0 && !err && <p className="mute">Aucun message.</p>}
      {err && <p className="hint err" role="alert">{err}</p>}
      <div className="vmm">
        {msgs?.map((m) => (
          <div className="vmr" key={key(m)}>
            <button type="button" className="ib" onClick={() => play(m)} aria-label={playing === key(m) ? 'Arrêter' : 'Écouter'}>{playing === key(m) ? <Pause size={15} /> : <Play size={15} />}</button>
            <span className="vmt"><b>{m.from}</b><small>{when(m.at)} · {dur(m.duration)}{m.folderName ? ` · ${m.folderName}` : ''}</small></span>
            <a className="ib" href={`${base}/${m.folder}/${m.id}/audio?dl=1`} aria-label="Télécharger" title="Télécharger"><Download size={15} /></a>
            <button type="button" className="ib dan" onClick={() => del(m)} aria-label="Supprimer" title="Supprimer"><Trash2 size={15} /></button>
          </div>
        ))}
      </div>
    </section>
  );
}
