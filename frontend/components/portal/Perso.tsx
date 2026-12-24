'use client';
// Personnaliser : nom et logo, blocs de la vue d'ensemble, design et icônes. Chaque choix est gardé tout de suite.
import { useContext, useRef, useState } from 'react';
import { ChevronDown, GripVertical, Plus, Trash2, Undo2 } from '@/components/icons';
import { Looks } from '@/components/Affichage';
import { useDrag } from '@/components/ops/rk-ui';
import { api } from '@/lib/api';
import { Ask, Card, Say, type Block, type HomeData, type Look, type Perm } from './parts';

const BLOCKS: [Block, string, Perm?][] = [['tiles', 'Chiffres clés'], ['more', 'Autres chiffres'], ['chart', 'Évolution des appels'], ['heat', 'Affluence par jour et par heure'], ['back', 'À rappeler', 'miss'], ['numbers', 'Numéros appelés'], ['queues', 'Files d’attente'], ['team', 'Par personne', 'people']];
const MAX = 200 * 1024;

// Le navigateur réduit l'image et la convertit en PNG : le serveur n'accepte rien d'autre.
async function shrink(f: File): Promise<string> {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image(); img.src = url; await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error();
    for (let k = Math.min(1, 480 / img.naturalWidth, 160 / img.naturalHeight); k > 0.01; k *= 0.7) {
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      const b64 = c.toDataURL('image/png').split(',')[1];
      if (b64.length * 0.75 <= MAX) return b64;
    }
    throw new Error();
  } catch { throw new Error('Cette image ne convient pas. Essayez-en une autre.'); } finally { URL.revokeObjectURL(url); }
}

export function Perso({ h, look }: { h: HomeData; look: (n: Partial<Look>, save?: boolean) => void }) {
  const { say, fail } = useContext(Say);
  const [busy, setBusy] = useState(false), [ask, setAsk] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const l = h.look;
  async function send(run: () => Promise<{ look: Look }>, done: string, all = false) {
    setBusy(true);
    try { const r = (await run()).look; look(all ? r : { logo: r.logo }, false); say(done); } catch (e) { fail(e); }
    setBusy(false); setAsk(false);
  }
  return (
    <div className="esp-per">
      <div className="esp-g">
        <div className="h"><Card title="Nom et logo">
          <label className="esp-f">Nom affiché<input className="in" maxLength={40} value={l.name} placeholder={h.client} onChange={(e) => look({ name: e.target.value })} /></label>
          <div className="esp-f"><span>Logo</span><div className="esp-logo">
            {l.logo && <img src={`/api/portal/logo?v=${l.logo}`} alt="Votre logo" />}
            <button type="button" className="btn" disabled={busy} onClick={() => file.current?.click()}>{l.logo ? 'Changer le logo' : <><Plus size={15} />Choisir une image</>}</button>
            {l.logo && <button type="button" className="ico" aria-label="Retirer le logo" title="Retirer le logo" disabled={busy} onClick={() => send(() => api('/portal/logo', { method: 'DELETE' }), 'Logo retiré')}><Trash2 size={18} /></button>}
            <input ref={file} type="file" accept="image/*" hidden aria-label="Logo" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) send(async () => api('/portal/logo', { method: 'PUT', body: { png: await shrink(f) } }), 'Logo enregistré'); }} /></div></div>
          <button type="button" className="btn esp-undo" onClick={() => setAsk(true)}><Undo2 size={15} />Revenir à l’apparence d’origine</button>
        </Card></div>
        {h.perms.stats && <div className="h"><Blocks h={h} look={look} /></div>}
      </div>
      <div className="ovp esp-looks"><Looks onPick={(p) => look(p)} /></div>
      {ask && <Ask title="Revenir à l’apparence d’origine ?" ok="Revenir" busy={busy} onOk={() => send(() => api('/portal/look', { method: 'DELETE' }), 'Apparence d’origine', true)} onClose={() => setAsk(false)}><p>Le nom, le logo, les couleurs et l’ordre des blocs seront effacés.</p></Ask>}
    </div>
  );
}

// Les blocs affichés, dans l'ordre, puis ceux qui sont masqués.
function Blocks({ h, look }: { h: HomeData; look: (n: Partial<Look>) => void }) {
  const l = h.look, can = BLOCKS.filter(([, , p]) => !p || h.perms[p]);
  const name = (k: Block) => BLOCKS.find(([x]) => x === k)![1];
  const shown = l.home.filter((k) => can.some(([x]) => x === k)), hidden = can.map(([k]) => k).filter((k) => !shown.includes(k));
  // Un bloc que la permission cache pour l'instant garde sa place au bout.
  const save = (home: Block[]) => look({ home: [...home, ...l.home.filter((k) => !shown.includes(k))] });
  const drag = useDrag(shown, save);
  const [told, setTold] = useState('');
  const move = (k: Block, by: number) => { const a = [...shown], i = a.indexOf(k), j = i + by; if (j < 0 || j >= a.length) return; a.splice(i, 1); a.splice(j, 0, k); save(a); setTold(`${name(k)}, position ${j + 1} sur ${a.length}`); };
  const sw = (k: Block, on: boolean) => <button type="button" role="switch" aria-checked={on} aria-label={`Afficher ${name(k)}`} className={`swo ${on ? 'on' : ''}`} onClick={() => save(on ? shown.filter((x) => x !== k) : [...shown, k])}><i /></button>;
  return <Card title="Vue d’ensemble"><ul className="esp-bl">
    {shown.map((k, i) => { const { cls, ...dp } = drag(k); return <li key={k} className={cls} {...dp}><GripVertical size={16} /><b>{name(k)}</b>
      <button type="button" className="ico up" aria-label={`Monter ${name(k)}`} disabled={!i} onClick={() => move(k, -1)}><ChevronDown size={16} /></button><button type="button" className="ico" aria-label={`Descendre ${name(k)}`} disabled={i === shown.length - 1} onClick={() => move(k, 1)}><ChevronDown size={16} /></button>{sw(k, true)}</li>; })}
    {hidden.map((k) => <li key={k} className="off"><b>{name(k)}</b>{sw(k, false)}</li>)}
  </ul><p className="esp-sr" role="status">{told}</p></Card>;
}
