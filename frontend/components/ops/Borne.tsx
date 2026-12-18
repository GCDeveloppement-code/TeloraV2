'use client';
// Bornes DECT. Deux écrans :
// - BorneFields : dans « Préparer un poste », une fois le modèle de borne choisi, les combinés
//   (un par compte : combiné n = compte n) et, pour un DECT Manager, ses bases radio.
// - BorneSchema : fiche de la borne, en schéma (bases, borne, comptes, combinés, utilisateurs).
//   On glisse une ligne libre sur un compte, on change un combiné, puis on enregistre.
import { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Radio, RotateCcw, Smartphone, X } from 'lucide-react';
import { api } from '@/lib/api';
import './borne.css';

export type Model = { id: string; brand: string; model: string; kind: 'filaire' | 'dect'; role?: 'poste' | 'borne' | 'base' | 'combine'; lines?: number; bases?: number; ipui?: boolean };
export type Line = { lineId: number; ext: string; who: string };
export type HRow = { model: string; ipui: string; lineId: number | null };
export type BRow = { mac: string; name: string; sync: number };

const ini = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const SYNC = [1, 2, 3, 4, 5];

// Combinés et bases d'une borne (formulaire de préparation).
export function BorneFields({ m, handsetModels, free, hs, bs, onHs, onBs }: { m: Model; handsetModels: string[]; free: Line[]; hs: HRow[]; bs: BRow[]; onHs: (v: HRow[]) => void; onBs: (v: BRow[]) => void }) {
  const cap = m.lines ?? 1, dm = (m.bases ?? 0) > 0;
  const taken = new Set(hs.map((h) => h.lineId).filter(Boolean));
  const setH = (k: number, p: Partial<HRow>) => onHs(hs.map((h, i) => (i === k ? { ...h, ...p } : h)));
  const setB = (k: number, p: Partial<BRow>) => onBs(bs.map((b, i) => (i === k ? { ...b, ...p } : b)));
  return (<>
    {dm && <section className="bdx-sec">
      <header><h4><Radio size={16} />Bases radio</h4><span className="mono mute">{bs.length} / {m.bases}</span></header>
      {bs.length > 0 && <div className="bdx-tb bdx-b"><span>N°</span><span>Adresse MAC</span><span>Emplacement</span><span>Synchro</span><span /></div>}
      {bs.map((b, k) => <div className="bdx-tb bdx-b bdx-row" key={k} style={{ animationDelay: `${Math.min(k, 4) * 40}ms` }}>
        <span className="bdx-n mono">{k + 1}</span>
        <input className="in mono" value={b.mac} onChange={(e) => setB(k, { mac: e.target.value })} placeholder="80:5E:C0:AA:00:01" aria-label={`MAC de la base ${k + 1}`} />
        <input className="in" value={b.name} onChange={(e) => setB(k, { name: e.target.value })} placeholder="Atelier" maxLength={40} aria-label={`Emplacement de la base ${k + 1}`} />
        <select className="in" value={b.sync} onChange={(e) => setB(k, { sync: Number(e.target.value) })} aria-label={`Niveau de synchro de la base ${k + 1}`}>{SYNC.map((s) => <option key={s} value={s}>Niveau {s}</option>)}</select>
        <button type="button" className="bdx-x" aria-label={`Retirer la base ${k + 1}`} onClick={() => onBs(bs.filter((_, i) => i !== k))}><X size={16} /></button>
      </div>)}
      {bs.length < (m.bases ?? 0) && <button type="button" className="chip add" onClick={() => onBs([...bs, { mac: '', name: '', sync: Math.min(bs.length + 1, 3) }])}><Plus size={14} />Ajouter une base</button>}
    </section>}
    <section className="bdx-sec">
      <header><h4><Smartphone size={16} />Combinés</h4><span className="bdx-cap"><span className="mono">{hs.length} / {cap}</span><i><b style={{ width: `${Math.max(3, Math.min(100, (hs.length / cap) * 100))}%` }} /></i></span></header>
      {hs.length > 0 && <div className={`bdx-tb ${m.ipui ? 'bdx-hi' : 'bdx-h'}`}><span>Compte</span><span>Modèle</span><span>Ligne</span>{m.ipui && <span>IPUI</span>}<span /></div>}
      {hs.map((h, k) => <div className={`bdx-tb ${m.ipui ? 'bdx-hi' : 'bdx-h'} bdx-row`} key={k} style={{ animationDelay: `${Math.min(k, 4) * 40}ms` }}>
        <span className="bdx-acc mono">{k + 1}</span>
        <select className="in" value={h.model} onChange={(e) => setH(k, { model: e.target.value })} aria-label={`Modèle du combiné ${k + 1}`}>{handsetModels.map((x) => <option key={x}>{x}</option>)}</select>
        <select className="in" value={h.lineId ?? ''} onChange={(e) => setH(k, { lineId: e.target.value ? Number(e.target.value) : null })} aria-label={`Ligne du combiné ${k + 1}`}>
          <option value="">Sans ligne</option>{free.filter((l) => l.lineId === h.lineId || !taken.has(l.lineId)).map((l) => <option key={l.lineId} value={l.lineId}>{l.ext} · {l.who}</option>)}</select>
        {m.ipui && <input className="in mono" value={h.ipui} onChange={(e) => setH(k, { ipui: e.target.value.toUpperCase() })} placeholder="0328D3C1A2" maxLength={10} aria-label={`IPUI du combiné ${k + 1}`} />}
        <button type="button" className="bdx-x" aria-label={`Retirer le combiné ${k + 1}`} onClick={() => onHs(hs.filter((_, i) => i !== k))}><X size={16} /></button>
      </div>)}
      {hs.length < cap && <button type="button" className="chip add" onClick={() => onHs([...hs, { model: handsetModels[0] ?? 'W73H', ipui: '', lineId: free.find((l) => !taken.has(l.lineId))?.lineId ?? null }])}><Plus size={14} />Ajouter un combiné</button>}
    </section>
  </>);
}

type View = { name: string; mac: string; lines: number; bases: number; ipui: boolean; dm: boolean; handsets: (HRow & Line & { n: number })[]; radio: BRow[]; free: Line[] };

// Fiche de la borne, en schéma.
export function BorneSchema({ id, deviceId, say, onDone }: { id: string; deviceId: string; say: (t: string) => void; onDone: () => void }) {
  const [cat, setCat] = useState<Model[]>([]);
  const [v, setV] = useState<View | null>(null);
  const [hs, setHs] = useState<HRow[]>([]);
  const [bs, setBs] = useState<BRow[]>([]);
  const [edBases, setEdBases] = useState(false);
  const [pick, setPick] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [fresh, setFresh] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/clients/${id}/devices/${deviceId}/borne`;
  const load = (r: View) => { setV(r); setHs(r.handsets.map((h) => ({ model: h.model || 'W73H', ipui: h.ipui, lineId: h.lineId }))); setBs(r.radio.map((b) => ({ ...b }))); setEdBases(false); };
  useEffect(() => { setV(null); api<View>(base).then(load).catch((e) => say(e.message)); }, [base]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api<Model[]>(`/clients/${id}/devices/models`).then(setCat).catch(() => null); }, [id]);
  const brand = v?.name.split(' ')[0] ?? 'Yealink';
  const fromCat = cat.filter((m) => m.role === 'combine' && m.brand === brand).map((m) => m.model);
  const models = [...new Set([...(fromCat.length ? fromCat : ['W73H']), ...hs.map((h) => h.model).filter(Boolean)])];

  const lines = useMemo(() => { const m = new Map<number, Line>(); for (const l of [...(v?.free ?? []), ...(v?.handsets ?? []).filter((h) => h.lineId)]) m.set(l.lineId!, { lineId: l.lineId!, ext: l.ext, who: l.who }); return m; }, [v]);
  const used = new Set(hs.map((h) => h.lineId).filter(Boolean));
  const tray = [...lines.values()].filter((l) => !used.has(l.lineId)).sort((a, b) => a.ext.localeCompare(b.ext, 'fr', { numeric: true }));
  const dirty = !!v && JSON.stringify({ hs, bs }) !== JSON.stringify({ hs: v.handsets.map((h) => ({ model: h.model || 'W73H', ipui: h.ipui, lineId: h.lineId })), bs: v.radio });
  if (!v) return <p className="loading"><Loader2 size={16} className="spin" />Lecture de la borne…</p>;

  const place = (k: number, lineId: number) => { setHs(hs.map((h, i) => (i === k ? { ...h, lineId } : h.lineId === lineId ? { ...h, lineId: null } : h))); setFresh(k); setPick(null); setTimeout(() => setFresh(null), 600); };
  const setH = (k: number, p: Partial<HRow>) => setHs(hs.map((h, i) => (i === k ? { ...h, ...p } : h)));
  const setB = (k: number, p: Partial<BRow>) => setBs(bs.map((b, i) => (i === k ? { ...b, ...p } : b)));
  async function save() {
    setBusy(true);
    try { load(await api<View>(base, { method: 'PUT', body: { handsets: hs, bases: bs } })); say('Borne enregistrée, elle relit sa configuration'); onDone(); }
    catch (e: any) { say(e.message); }
    setBusy(false);
  }

  return (
    <div className="bdx">
      <div className={`bdx-map ${v.dm ? '' : 'mono-cell'}`}>
        {v.dm && <section className="bdx-col" aria-label="Bases radio">
          <header><h4>Bases radio</h4><button className="btn ghost sm2" onClick={() => setEdBases(!edBases)}>{edBases ? 'Terminé' : 'Modifier'}</button></header>
          {bs.map((b, k) => <div key={k} className="bdx-chain" style={{ animationDelay: `${Math.min(k, 5) * 40}ms` }}>
            {edBases ? <div className="bdx-node ed">
              <input className="in" value={b.name} onChange={(e) => setB(k, { name: e.target.value })} placeholder="Emplacement" aria-label={`Emplacement de la base ${k + 1}`} />
              <input className="in mono" value={b.mac} onChange={(e) => setB(k, { mac: e.target.value })} placeholder="80:5E:C0:AA:00:01" aria-label={`MAC de la base ${k + 1}`} />
              <div style={{ display: 'flex', gap: 6 }}><select className="in" value={b.sync} onChange={(e) => setB(k, { sync: Number(e.target.value) })} aria-label="Niveau de synchro">{SYNC.map((s) => <option key={s} value={s}>Niveau {s}</option>)}</select>
                <button className="bdx-x" aria-label={`Retirer la base ${k + 1}`} onClick={() => setBs(bs.filter((_, i) => i !== k))}><X size={16} /></button></div>
            </div> : <div className="bdx-node">
              <span className="bdx-ic"><Radio size={18} /></span>
              <span className="bdx-t"><b>{b.name || `Base ${k + 1}`}</b><small className="mono">{b.mac.replace(/(..)(?=.)/g, '$1:')}</small></span>
              <span className="bdx-lvl">Niv. {b.sync}</span>
            </div>}
            {k < bs.length - 1 && <i className="bdx-v" aria-hidden="true" />}
          </div>)}
          {edBases && bs.length < v.bases && <button className="chip add" onClick={() => setBs([...bs, { mac: '', name: '', sync: Math.min(bs.length + 1, 3) }])}><Plus size={14} />Ajouter une base</button>}
          {!bs.length && !edBases && <p className="mute">Aucune base déclarée.</p>}
        </section>}

        <section className="bdx-core" aria-label="Borne">
          <div className="bdx-ring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" /></svg>
            <span><b>{v.name.replace(/^\S+\s/, '')}</b><small className="mono">{hs.filter((h) => h.lineId).length} / {v.lines}</small></span></div>
          <small className="mono mute">{v.mac}</small>
        </section>

        <section className="bdx-col wide" aria-label="Comptes et combinés">
          <header><h4>Comptes et combinés</h4><span className="mono mute">{hs.length} / {v.lines}</span></header>
          {hs.map((h, k) => { const l = h.lineId ? lines.get(h.lineId) : null; return (
            <div key={k} className="bdx-acct" style={{ animationDelay: `${Math.min(k, 8) * 35}ms` }}>
              <i className="bdx-f" aria-hidden="true" />
              <span className="bdx-acc mono">{k + 1}</span>
              <div className="bdx-node hs">
                <Smartphone size={17} className="mute" />
                <select className="bdx-sel" value={h.model} onChange={(e) => setH(k, { model: e.target.value })} aria-label={`Modèle du combiné ${k + 1}`}>{models.map((x) => <option key={x}>{x}</option>)}</select>
                {v.ipui && <input className="bdx-ipui mono" value={h.ipui} onChange={(e) => setH(k, { ipui: e.target.value.toUpperCase() })} placeholder="IPUI" maxLength={10} aria-label={`IPUI du combiné ${k + 1}`} />}
              </div>
              <i className="bdx-f" aria-hidden="true" />
              <div className={`bdx-drop ${l ? 'has' : ''} ${over === k ? 'over' : ''} ${fresh === k ? 'fresh' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver(null)}
                onDrop={(e) => { e.preventDefault(); setOver(null); const lid = Number(e.dataTransfer.getData('text/plain')); if (lid) place(k, lid); }}>
                {l ? <span className="bdx-u"><span className="bdx-av">{ini(l.who)}</span><span className="bdx-t"><b>{l.who}</b><small className="mono">{l.ext}</small></span>
                  <button className="bdx-x" aria-label={`Retirer ${l.who} du compte ${k + 1}`} onClick={() => setH(k, { lineId: null })}><X size={15} /></button></span>
                  : pick ? <button className="bdx-here" onClick={() => place(k, pick)}>Placer ici</button> : <span className="mute">Glisser une ligne</span>}
              </div>
              <button className="bdx-x" aria-label={`Retirer le combiné ${k + 1}`} onClick={() => setHs(hs.filter((_, i) => i !== k))}><X size={16} /></button>
            </div>); })}
          {hs.length < v.lines && <button className="chip add bdx-add" onClick={() => setHs([...hs, { model: models[0] ?? 'W73H', ipui: '', lineId: null }])}><Plus size={14} />Ajouter un combiné</button>}
        </section>
      </div>

      <div className="bdx-foot">
        <span className="mute bdx-tl">Sans combiné</span>
        {tray.map((l) => <button key={l.lineId} className={`bdx-chip ${pick === l.lineId ? 'on' : ''}`} draggable
          onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(l.lineId)); e.dataTransfer.effectAllowed = 'move'; }}
          onClick={() => setPick(pick === l.lineId ? null : l.lineId)} aria-pressed={pick === l.lineId}>
          <span className="bdx-av sm">{ini(l.who)}</span>{l.who}<span className="mono mute">{l.ext}</span></button>)}
        {!tray.length && <span className="mute">Toutes les lignes ont un combiné.</span>}
        <span style={{ flex: 1 }} />
        {dirty && <button className="btn ghost" onClick={() => load(v)}><RotateCcw size={15} />Annuler</button>}
        <button className="btn pri" disabled={!dirty || busy} onClick={save}>{busy ? <Loader2 size={15} className="spin" /> : null}Enregistrer et resynchroniser</button>
      </div>
    </div>
  );
}
