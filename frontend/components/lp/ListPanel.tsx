'use client';
// Briques communes de la mise en page « liste + panneau ».
import { Search } from '@/components/icons';
import { hueOf, iniOf } from '@/components/services/engine';
import './lp.css';

export function LP({ tool, list, panel, panelKey, narrow }: { tool?: React.ReactNode; list: React.ReactNode; panel: React.ReactNode; panelKey?: string | number | null; narrow?: boolean }) {
  return (
    <div className={`lp ${narrow ? 'narrow' : ''}`}>
      {tool && <div className="ltool">{tool}</div>}
      <div className="lwrap">
        <div className="llist" role="listbox" aria-label="Liste">{list}</div>
        <div className="lpan">{panelKey == null ? panel : <div key={panelKey} className="lpanin">{panel}</div>}</div>
      </div>
    </div>
  );
}

export function LSearch({ value, onChange, placeholder = 'Rechercher' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return <label className="lsrch"><Search size={15} /><input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} /></label>;
}

export function LGroup({ label, n }: { label: string; n?: number }) {
  return <p className="lgh">{label}{n != null && <b className="num">{n}</b>}</p>;
}

interface RowProps { on?: boolean; mod?: boolean; nest?: boolean; onClick: () => void; icon?: React.ReactNode; who?: string; title: React.ReactNode; sub?: React.ReactNode; subTone?: 'bad' | 'warn' | 'acc'; mono?: React.ReactNode; dot?: string; right?: React.ReactNode; i?: number }
export function LRow({ on, mod, nest, onClick, icon, who, title, sub, subTone, mono, dot, right, i = 0 }: RowProps) {
  return (
    <button role="option" aria-selected={!!on} className={`lrow ${on ? 'on' : ''} ${mod ? 'mod' : ''} ${nest ? 'nest' : ''}`} style={{ animationDelay: `${Math.min(i * 30, 240)}ms` }} onClick={onClick}>
      {who ? <span className={`av ${hueOf(who)}`}>{iniOf(who)}</span> : <span className="lic">{icon}</span>}
      <span className="ltx"><b>{title}</b>{sub != null && <small className={subTone ? `t-${subTone}` : ''}>{sub}</small>}</span>
      {right}
      {mono != null && <span className="num lmono">{mono}</span>}
      {dot != null && <span className={`dot ${dot}`} />}
      <span className="lmk" />
    </button>
  );
}

export function LHead({ big, kind, title, state }: { big: React.ReactNode; kind?: string; title: React.ReactNode; state?: React.ReactNode }) {
  return (
    <header className="lph">
      {big}
      <span className="ltx">{kind && <span className="pk">{kind}</span>}<b className="lpt">{title}</b></span>
      {state}
    </header>
  );
}

export function LSec({ label, children, wide, right }: { label?: string; children: React.ReactNode; wide?: boolean; right?: React.ReactNode }) {
  return (
    <section className={`lsec2 ${wide ? 'wide' : ''}`}>
      {(label || right) && <div className="lsech">{label && <p className="lbl">{label}</p>}{right}</div>}
      {children}
    </section>
  );
}
