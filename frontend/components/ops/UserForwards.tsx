'use client';
// Dans la fiche d'un utilisateur : ses renvois tels qu'ils sont dans Wazo
// (appliqués tout de suite), à côté de la suite « si pas de réponse » du
// brouillon. On les modifie dans Présence et renvois.
import { useEffect, useState } from 'react';
import { ChevronRight, Loader2, PhoneForwarded } from '@/components/icons';
import { api } from '@/lib/api';
import { Mode } from '@/components/Mode';

type Fw = { enabled: boolean; dest: { label: string } | null };
type Person = { uuid: string; ext: string; dnd: boolean; fwd: Record<'unconditional' | 'busy' | 'noanswer', Fw> };
const ROWS = [['unconditional', 'Renvoi immédiat'], ['busy', 'Si occupé'], ['noanswer', 'Si pas de réponse']] as const;

export function UserForwards({ id, ext, go }: { id: string; ext: string; go: () => void }) {
  const [p, setP] = useState<Person | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api<{ people: Person[] }>(`/clients/${id}/ops/pres/board`).then((b) => live && setP(b.people.find((x) => String(x.ext) === ext) ?? null)).catch(() => live && setP(null));
    return () => { live = false; };
  }, [id, ext]);
  return (
    <section className="eds ufw">
      <h3><PhoneForwarded size={15} />Renvois de la personne<Mode k="i" /></h3>
      {p === undefined && <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={14} /></span>Lecture dans Wazo…</p>}
      {p === null && <p className="mute">Pas encore dans Wazo : publie d’abord.</p>}
      {p && (<>
        <div className="ufw-l">
          <div className={`ufw-r ${p.dnd ? 'on' : ''}`}><span>Ne pas déranger</span><b>{p.dnd ? 'Activé' : 'Non'}</b></div>
          {ROWS.map(([k, l]) => (
            <div key={k} className={`ufw-r ${p.fwd[k].enabled ? 'on' : ''}`}><span>{l}</span><b>{p.fwd[k].enabled ? p.fwd[k].dest?.label ?? 'Activé' : 'Non'}</b></div>))}
        </div>
        {p.fwd.noanswer.enabled && <small className="ufw-n">Passe avant « Si pas de réponse en 20 s »</small>}
        <button className="btn sm2" onClick={go}>Modifier les renvois<ChevronRight size={14} /></button>
      </>)}
    </section>
  );
}
