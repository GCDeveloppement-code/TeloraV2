'use client';
// Téléphones : la sonnerie, à écouter avant de choisir, et le fond d'écran, vu comme sur le poste.
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Moon, Play, Plus, Smartphone, Square, Trash2 } from '@/components/icons';
import { api } from '@/lib/api';
import { Card, Say, useBlock } from './parts';

type Phone = { id: string; who: { name: string; ext: string }[]; kind: 'fixe' | 'sansfil' | 'autre'; model: string; ring: string; wall: string | null; pending: boolean };
type Data = { phones: Phone[]; rings: { id: string; label: string }[]; walls: { id: string; label: string }[]; own: string[]; night: boolean };
const NONE = 'Default.jpg', MAX = 340 * 1024;
const src = (id: string) => `${id.startsWith('perso-') ? '/api/fonds' : '/fonds'}/${id}-480x272.jpg`;
const names = (p: Phone) => p.who.map((w) => w.name || `Poste ${w.ext}`).join(', ');
// Les sonneries d'usine sont dans le téléphone : pas de fichier à faire entendre.
const ringName = (d: Data, id: string) => d.rings.find((r) => r.id === id)?.label ?? 'Sonnerie du téléphone';
const heard = (id: string) => id.startsWith('Telora-');

// Une seule sonnerie à la fois, coupée en quittant l'écran.
function usePlay() {
  const audio = useRef<HTMLAudioElement | null>(null), [on, setOn] = useState('');
  const { say } = useContext(Say);
  const stop = useCallback(() => { audio.current?.pause(); audio.current = null; setOn(''); }, []);
  useEffect(() => () => { audio.current?.pause(); audio.current = null; }, []);
  const toggle = (key: string, file: string) => {
    if (on === key) return stop();
    stop(); const a = new Audio(`/sonneries/${file}`); audio.current = a; setOn(key);
    a.onended = () => { if (audio.current === a) stop(); };
    a.play().catch(() => { if (audio.current === a) { stop(); say('La sonnerie ne peut pas être lue par ce navigateur.'); } });
  };
  return { on, toggle, stop };
}
type Player = ReturnType<typeof usePlay>;
const Listen = ({ p, k, file, label }: { p: Player; k: string; file: string; label: string }) => <button type="button" className="ico" aria-label={`${p.on === k ? 'Arrêter' : 'Écouter'} ${label}`} title={p.on === k ? 'Arrêter' : 'Écouter'} onClick={() => p.toggle(k, file)}>{p.on === k ? <Square size={16} /> : <Play size={16} />}</button>;

// Le navigateur recadre l'image au format du plus grand écran et l'allège : JPEG, fond sombre sous un logo détouré.
async function crop(f: File): Promise<string> {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight; if (!w || !h) throw new Error();
    const c = document.createElement('canvas'); c.width = 1024; c.height = 600;
    const g = c.getContext('2d')!, k = Math.max(1024 / w, 600 / h);
    g.fillStyle = '#26303f'; g.fillRect(0, 0, 1024, 600); g.imageSmoothingQuality = 'high'; g.drawImage(img, (1024 - w * k) / 2, (600 - h * k) / 2, w * k, h * k);
    for (let q = 0.88; q > 0.3; q -= 0.12) { const b64 = c.toDataURL('image/jpeg', q).split(',')[1]; if (b64.length * 0.75 <= MAX) return b64; }
    throw new Error();
  } catch { throw new Error('Cette image ne convient pas. Essayez-en une autre.'); } finally { URL.revokeObjectURL(url); }
}

export function Phones() {
  const { data, setData, wait } = useBlock<Data>('/portal/phones');
  const [edit, setEdit] = useState<Phone | 'all' | null>(null), [q, setQ] = useState('');
  const play = usePlay();
  const open = (p: Phone | 'all') => { play.stop(); setEdit(p); };
  const fixed = data?.phones.filter((p) => p.kind === 'fixe') ?? [];
  const list = data?.phones.filter((p) => `${names(p)} ${p.who.map((w) => w.ext).join(' ')} ${p.model}`.toLowerCase().includes(q.trim().toLowerCase())) ?? [];
  return <Card title="Sonnerie et fond d’écran" right={fixed.length > 1 && <button type="button" className="btn" onClick={() => open('all')}><Smartphone size={15} />Changer sur tous</button>}>{wait ?? <>
    {data!.phones.length > 8 && <label className="esp-f"><span>Chercher un téléphone</span><input className="in" type="search" value={q} onChange={(e) => setQ(e.target.value)} /></label>}
    <ul className="esp-l esp-scr">{list.map((p) => <li key={p.id}><div className="esp-row esp-ph">
      <Screen wall={p.wall} />
      <span className="esp-who"><b>{names(p)}{p.pending && <span className="esp-tag">Appliqué cette nuit</span>}</b><small>{p.who.map((w) => w.ext).join(', ')} · {p.model}</small>
        {p.kind === 'fixe' && <small>{ringName(data!, p.ring)}</small>}</span>
      {p.kind === 'fixe' ? <>{heard(p.ring) && <Listen p={play} k={p.id} file={p.ring} label={`la sonnerie de ${names(p)}`} />}<button type="button" className="btn" aria-label={`Modifier le téléphone de ${names(p)}`} onClick={() => open(p)}>Modifier</button></>
        : <small className="mute">{p.kind === 'sansfil' ? 'Se règle dans le menu du combiné' : 'Se règle dans le menu du téléphone'}</small>}</div></li>)}</ul>
    {list.length === 0 && <p className="esp-none">Aucun téléphone.</p>}
    {edit && <Editor d={data!} phone={edit === 'all' ? null : edit} fixed={fixed} onData={setData} onClose={() => setEdit(null)} />}</>}</Card>;
}

// Petit écran de téléphone. null : pas de fond possible, l'écran reste neutre.
const Screen = ({ wall, big }: { wall: string | null; big?: boolean }) => <span className={`esp-sc ${big ? 'big' : ''} ${wall === null ? 'none' : ''}`} aria-hidden="true" style={wall && wall !== NONE ? { backgroundImage: `url(${src(wall)})` } : undefined}>{wall !== null ? <b>14:30</b> : <Smartphone size={big ? 24 : 17} />}</span>;

function Editor({ d, phone, fixed, onData, onClose }: { d: Data; phone: Phone | null; fixed: Phone[]; onData: (f: (o: Data | null) => Data | null) => void; onClose: () => void }) {
  const { say, fail } = useContext(Say), play = usePlay();
  const ref = useRef<HTMLDialogElement>(null), file = useRef<HTMLInputElement>(null);
  const [ring, setRing] = useState(phone?.ring ?? ''), [wall, setWall] = useState(phone ? phone.wall ?? '' : ''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => { ref.current?.showModal(); (ref.current?.querySelector<HTMLElement>('input:checked') ?? ref.current?.querySelector<HTMLElement>('input'))?.focus(); }, []);
  const screens = phone ? (phone.wall !== null ? 1 : 0) : fixed.filter((p) => p.wall !== null).length;
  const body = { ...(phone ? { phone: phone.id } : {}), ...(ring && ring !== phone?.ring ? { ring } : {}), ...(wall && wall !== phone?.wall ? { wall } : {}) };
  const dirty = 'ring' in body || 'wall' in body;
  // Une session finie ramène à la connexion ; le reste se lit dans la fenêtre, au-dessus de la page.
  const oops = (e: any) => { if (e.status === 401) fail(e); else setErr(e.message); };
  async function save(apply: 'now' | 'night') {
    setBusy(true); setErr('');
    try {
      const r = await api<Data & { sent: number; failed: number }>('/portal/phones', { method: 'PUT', body: { ...body, apply } });
      onData(() => r); ref.current?.close();
      say(r.failed ? `${r.failed > 1 ? `${r.failed} téléphones n’ont pas répondu` : 'Un téléphone n’a pas répondu'} : le changement se fera à son prochain redémarrage` : apply === 'night' ? 'C’est noté, le changement se fera cette nuit' : `${r.sent > 1 ? 'Les téléphones redémarrent' : 'Le téléphone redémarre'} avec vos choix`);
    } catch (e) { oops(e); }
    setBusy(false);
  }
  async function add(f: File) {
    setBusy(true); setErr('');
    try { const r = await api<{ id: string; own: string[] }>('/portal/walls', { method: 'POST', body: { jpg: await crop(f) } }); onData((o) => o && { ...o, own: r.own }); setWall(r.id); } catch (e) { oops(e); }
    setBusy(false);
  }
  async function remove(id: string) {
    setBusy(true); setErr('');
    try { const r = await api<{ own: string[] }>(`/portal/walls/${id}`, { method: 'DELETE' }); onData((o) => o && { ...o, own: r.own }); if (wall === id) setWall(phone?.wall ?? ''); } catch (e) { oops(e); }
    setBusy(false);
  }
  const tile = (id: string, label: string) => <label key={id} className={`esp-wl ${wall === id ? 'on' : ''}`}><input type="radio" name="wall" checked={wall === id} onChange={() => setWall(id)} /><Screen wall={id} big /><span>{label}</span></label>;
  return <dialog ref={ref} className="esp-dlg esp-ped" aria-labelledby="esp-ped" onClose={onClose}>
    <h2 id="esp-ped">{phone ? names(phone) : `Les ${fixed.length} téléphones`}</h2>
    <div className="esp-pb2">
      <fieldset><legend>Sonnerie</legend><div className="esp-rl">
        {phone && !d.rings.some((r) => r.id === phone.ring) && <div className={ring === phone.ring ? 'on' : ''}><label><input type="radio" name="ring" checked={ring === phone.ring} onChange={() => setRing(phone.ring)} />{ringName(d, phone.ring)}</label></div>}
        {d.rings.map((r) => <div key={r.id} className={ring === r.id ? 'on' : ''}><label><input type="radio" name="ring" checked={ring === r.id} onChange={() => setRing(r.id)} />{r.label}</label>{heard(r.id) && <Listen p={play} k={r.id} file={r.id} label={r.label} />}</div>)}</div></fieldset>
      {screens > 0 ? <fieldset><legend>Fond d’écran</legend>{!phone && screens < fixed.length && <p className="mute">{`${fixed.length - screens} téléphone${fixed.length - screens > 1 ? 's ont un écran' : ' a un écran'} sans fond possible.`}</p>}<div className="esp-wg">
        {tile(NONE, 'D’origine')}{d.walls.map((w) => tile(w.id, w.label))}
        {d.own.map((id, i) => <div key={id} className="esp-own">{tile(id, `Votre image${d.own.length > 1 ? ` ${i + 1}` : ''}`)}<button type="button" className="ico" aria-label={`Supprimer votre image ${i + 1}`} title="Supprimer" disabled={busy} onClick={() => remove(id)}><Trash2 size={15} /></button></div>)}
        <button type="button" className="esp-wa" disabled={busy} onClick={() => file.current?.click()}><Plus size={20} />Votre image</button>
        <input ref={file} type="file" accept="image/*" hidden aria-label="Votre image" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) add(f); }} /></div></fieldset>
        : <p className="mute">{phone ? `L’écran du ${phone.model} n’affiche pas de fond.` : 'Vos téléphones n’affichent pas de fond d’écran.'}</p>}
    </div>
    {err && <p className="esp-err" role="alert">{err}</p>}
    <div className="esp-pf"><p>{phone ? 'Le téléphone redémarre' : 'Les téléphones redémarrent'} : un appel en cours serait coupé.</p><div className="esp-acts"><button type="button" className="btn" onClick={() => ref.current?.close()}>Annuler</button>
      {d.night && <button type="button" className="btn" disabled={busy || !dirty} onClick={() => save('night')}><Moon size={15} />Cette nuit</button>}<button type="button" className="btn pri" disabled={busy || !dirty} onClick={() => save('now')}>Maintenant</button></div></div>
  </dialog>;
}
