'use client';
// L'écran d'un poste. Téléphone fixe : l'écran entouré de ses vraies touches, disposées comme le
// dit le catalogue des modèles. Sans fil : le combiné seul, il n'a pas de touches programmables.
import { useState } from 'react';
import { ChevronLeft, ChevronRight, PhoneOff, Wrench } from '@/components/icons';
import { useApi } from '@/lib/cache';
import { KIND, kindOf, type Key, type View } from './Keys';
import './tel.css';

export type TelState = 'ok' | 'off' | 'fail' | 'none';

export function Screen({ ext, who, st, detail }: { ext: string; who: string; st: TelState; detail: string }) {
  const on = st === 'ok';
  return (
    <div className={`tsc ${on ? '' : 'off'}`}>
      <span className="tex mono">{ext}</span>
      {on ? <><time>{new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</time><b>{who}</b>{detail === 'En communication' && <span className="tst">{detail}</span>}</>
        : <><PhoneOff size={28} /><b>{st === 'fail' ? detail : 'Hors ligne'}</b></>}
    </div>
  );
}

export const Handset = (p: { ext: string; who: string; st: TelState; detail: string }) => <div className="tel combi" role="img" aria-label={`Combiné ${p.ext}, ${p.who}`}><Screen {...p} /></div>;

export function DeskPhone({ id, uuid, ext, who, st, detail, onKey }: { id: string; uuid: string | null; ext: string; who: string; st: TelState; detail: string; onKey: (pos: number) => void }) {
  const { data, error } = useApi<View>(uuid ? `/clients/${id}/funckeys?user=${uuid}` : null);
  const [page, setPage] = useState(0);
  const v = data?.sel?.uuid === uuid ? data : null, ph = v?.phone;
  const touch = ph?.layout === 'touch';
  const nl = !ph ? 0 : touch ? 6 : ph.left, nr = !ph ? 0 : touch ? 6 : ph.right, per = nl + nr;
  const keys = new Map((v?.keys ?? []).map((k) => [k.pos, k]));
  const pages = per ? Math.max(ph!.pages, Math.ceil(Math.max(0, ...keys.keys()) / per), 1) : 1;
  const col = (from: number, n: number) => n > 0 && <div className="tkc">{Array.from({ length: n }, (_, i) => page * per + from + i + 1).map((pos) => <TelKey key={pos} pos={pos} k={keys.get(pos)} live={st === 'ok'} onClick={() => onKey(pos)} />)}</div>;
  return (
    <div className="telw">
      <div className={`tel ${per ? (nl ? '' : 'droite') : 'seul'} ${ph?.screen === 'mono' ? 'gris' : ''}`} role="group" aria-label={`Écran${per ? ' et touches' : ''} du poste ${ext}`}>
        {col(0, nl)}<Screen ext={ext} who={who} st={st} detail={detail} />{col(nl, nr)}
      </div>
      {pages > 1 && <div className="telp"><button type="button" className="ico" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Touches précédentes"><ChevronLeft size={16} /></button>
        <span className="num">{page + 1} / {pages}</span><button type="button" className="ico" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} aria-label="Touches suivantes"><ChevronRight size={16} /></button></div>}
      {error && <p className="hint err" role="alert">Touches non lues : {error}</p>}
    </div>
  );
}

function TelKey({ pos, k, live, onClick }: { pos: number; k?: Key; live: boolean; onClick: () => void }) {
  const I = k?.dest ? KIND[kindOf(k.dest)]?.icon ?? Wrench : null;
  return (
    <button type="button" className={`tkl ${k ? '' : 'vide'}`} onClick={onClick} aria-label={k ? `Touche ${pos} : ${k.label || k.title}` : `Touche ${pos} libre : programmer`}>
      <i className="tkn num">{pos}</i>{I && <I size={15} />}<span>{k ? k.label || k.title : 'Libre'}</span>{live && k?.blf && k.dest?.type === 'user' && <i className={`dot ${k.st}`} />}
    </button>
  );
}
