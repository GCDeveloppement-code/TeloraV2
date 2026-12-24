'use client';
// Fichiers d'un son tels qu'ils sont dans Wazo : durée, format, écoute, remplacement, et
// conversion de ceux que la téléphonie ne sait pas lire.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Music, Pause, Play, RefreshCw } from '@/components/icons';
import { api } from '@/lib/api';
import './sounds.css';

interface F { f: string; fmt: string; dur: number | null; ok: boolean; err?: string }
const time = (s: number) => { const n = Math.max(1, Math.round(s)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
const Spin = () => <span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={15} /></span>;

export function SoundFiles({ cid, sid, v, say, replace }: { cid: string; sid: string; v: number; say: (t: string) => void; replace: (f: string) => void }) {
  const base = `/clients/${cid}/sounds/${encodeURIComponent(sid)}`;
  const [files, setFiles] = useState<F[] | null>(null);
  const [err, setErr] = useState('');
  const [play, setPlay] = useState<{ f: string; on: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);

  const stop = useCallback(() => { const a = audio.current; audio.current = null; if (a) { a.onended = a.onerror = a.onplaying = null; a.pause(); a.removeAttribute('src'); } setPlay(null); }, []);
  const load = useCallback(() => api<{ files: F[] }>(`${base}/info`).then((r) => { setFiles(r.files); setErr(''); }).catch((e) => { setFiles([]); setErr(e.message); }), [base]);
  useEffect(() => { setFiles(null); load(); return stop; }, [load, stop, v]);

  const listen = (f: string) => {
    const was = play?.f; stop(); setErr('');
    if (was === f) return;
    const url = `${base}/audio?f=${encodeURIComponent(f)}`, a = new Audio(`/api${url}`);
    const fail = async () => {
      if (audio.current !== a) return;
      stop();
      // Le lecteur ne dit pas pourquoi : la réponse du serveur, si.
      const m = await fetch(`/api${url}`, { credentials: 'same-origin' }).then(async (r) => (r.ok ? '' : (await r.json().catch(() => null))?.message)).catch(() => '');
      setErr(m || 'Lecture impossible dans ce navigateur');
    };
    audio.current = a; setPlay({ f, on: false });
    a.onplaying = () => setPlay({ f, on: true }); a.onended = stop; a.onerror = fail; a.play().catch(fail);
  };
  const convert = async () => {
    stop(); setBusy(true); setErr('');
    try { await api(`${base}/convert`, { method: 'POST' }); say('Son converti'); await load(); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };

  const bad = !!files?.some((x) => !x.ok && !x.err);
  return (
    <section className="eds sfl">
      <h3 aria-level={2}><Music size={15} aria-hidden="true" />Fichier</h3>
      {files === null && <p className="mute" role="status">Lecture dans Wazo…</p>}
      {files?.map((x) => (
        <div className="vor" key={x.f}>
          <span className="vol">{files.length > 1 && <small>{x.f}</small>}<b className="num">{x.dur ? time(x.dur) : 'Durée inconnue'}</b><small>{x.fmt || x.err}</small>{x.fmt && x.err && <small>{x.err}</small>}</span>
          <span className="ract">
            {!x.err && <button type="button" className="btn" onClick={() => listen(x.f)}>{play?.f === x.f ? (play.on ? <Pause size={15} aria-hidden="true" /> : <Spin />) : <Play size={15} aria-hidden="true" />}{play?.f === x.f ? 'Arrêter' : 'Écouter'}</button>}
            <button type="button" className="btn" onClick={() => { stop(); replace(x.f); }}><RefreshCw size={15} aria-hidden="true" />Remplacer</button>
          </span>
        </div>
      ))}
      {files?.length === 0 && !err && <div className="vor"><span className="vol"><b>Aucun fichier</b></span><button type="button" className="btn" onClick={() => replace('')}><RefreshCw size={15} aria-hidden="true" />Ajouter un fichier</button></div>}
      {bad && <div className="vor"><span className="hint warn">Ce format ne passe pas au téléphone</span><button type="button" className="btn pri" disabled={busy} onClick={convert}>{busy ? <Spin /> : <RefreshCw size={15} aria-hidden="true" />}Convertir</button></div>}
      {err && <p className="hint err" role="alert">{err}</p>}
    </section>
  );
}
