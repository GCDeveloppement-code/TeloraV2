'use client';
// Annuaires téléphoniques d'un client : création, contacts, import et export
// CSV. Chaque annuaire est visible sur les postes (touche Annuaire) et sert à
// afficher le nom de l'appelant sur les appels entrants.
import { ask } from '@/components/Ask';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BookUser, Download, Loader2, Pencil, Phone, Plus, Search, Smartphone, Trash2, Upload, Users, X } from '@/components/icons';
import { Sheet } from '@/components/Sheet';
import { api } from '@/lib/api';
import { hueOf, iniOf } from '@/components/services/engine';
import { Help } from '@/components/Help';

interface Book { uuid: string; name: string; description: string; count: number | null; onPhones: boolean }
interface Contact { id: string; firstname: string; lastname: string; company: string; number: string; mobile: string; email: string; display_name: string }
const EMPTY = { firstname: '', lastname: '', company: '', number: '', mobile: '', email: '' };
type Form = typeof EMPTY & { id?: string };

export function Phonebook({ id, say }: { id: string; say: (t: string) => void }) {
  const base = `/clients/${id}/phonebooks`;
  const [data, setData] = useState<{ users: number | null; books: Book[] } | null>(null);
  const [err, setErr] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [list, setList] = useState<{ total: number; filtered: number; items: Contact[] } | null>(null);
  const [q, setQ] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [bookForm, setBookForm] = useState<{ uuid?: string; name: string; description: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [rep, setRep] = useState<{ created: number; ignored: number; errors: { line: number; error: string }[] } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const load = useCallback(() => api<{ users: number | null; books: Book[] }>(base).then((r) => { setData(r); setErr(''); setSel((s) => (s && r.books.some((b) => b.uuid === s) ? s : r.books[0]?.uuid ?? null)); }).catch((e) => setErr(e.message)), [base]);
  useEffect(() => { load(); }, [load]);
  const loadContacts = useCallback((search = q) => { if (!sel) { setList(null); return; } api<{ total: number; filtered: number; items: Contact[] }>(`${base}/${sel}/contacts?search=${encodeURIComponent(search)}`).then(setList).catch((e) => say(e.message)); }, [base, sel, q, say]);
  useEffect(() => { setList(null); setForm(null); setRep(null); loadContacts(''); setQ(''); }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(() => loadContacts(q), 250); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(key: string, ok: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try { await fn(); if (ok) say(ok); } catch (e: any) { say(e.message); setBusy(''); return false; }
    setBusy(''); return true;
  }
  const book = data?.books.find((b) => b.uuid === sel);

  async function saveBook(e: React.FormEvent) {
    e.preventDefault(); if (!bookForm?.name.trim()) return;
    const f = bookForm;
    const okk = await run('book', f.uuid ? 'Annuaire renommé' : `Annuaire « ${f.name.trim()} » créé et visible sur les postes`, async () => {
      const r = await api<{ users: number | null; books: Book[] }>(f.uuid ? `${base}/${f.uuid}` : base, { method: f.uuid ? 'PUT' : 'POST', body: { name: f.name, description: f.description } });
      setData(r); if (!f.uuid) setSel(r.books.find((b) => b.name === f.name.trim())?.uuid ?? sel);
    });
    if (okk) setBookForm(null);
  }
  async function delBook(b: Book) {
    if (!await ask({ title: `Supprimer l’annuaire « ${b.name} » ?`, text: `Ses ${b.count ?? ''} contacts seront supprimés, les postes ne le verront plus.`, ok: 'Supprimer', danger: true })) return;
    await run('del', 'Annuaire supprimé', async () => setData(await api(`${base}/${b.uuid}`, { method: 'DELETE' })));
  }
  async function saveContact(e: React.FormEvent) {
    e.preventDefault(); if (!form || !sel) return;
    const { id: cid, ...body } = form;
    const okk = await run('c', cid ? 'Contact modifié' : 'Contact ajouté', () => api(cid ? `${base}/${sel}/contacts/${cid}` : `${base}/${sel}/contacts`, { method: cid ? 'PUT' : 'POST', body }));
    if (okk) { setForm(null); loadContacts(); load(); }
  }
  async function delContact(c: Contact) {
    if (!sel || !await ask({ title: `Supprimer ${c.display_name} ?`, ok: 'Supprimer', danger: true })) return;
    if (await run(c.id, 'Contact supprimé', () => api(`${base}/${sel}/contacts/${c.id}`, { method: 'DELETE' }))) { loadContacts(); load(); }
  }
  async function importFile(f: File) {
    if (!sel) return;
    if (f.size > 5 * 1024 * 1024) { say('Fichier trop lourd : 5 Mo au plus'); return; }
    setBusy('imp'); setRep(null);
    try {
      const r = await fetch(`/api${base}/${sel}/import`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'text/csv' }, body: await f.arrayBuffer() });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message ?? `Import refusé (${r.status})`);
      setRep(j); say(`${j.created} contact${j.created > 1 ? 's' : ''} importé${j.created > 1 ? 's' : ''}`); loadContacts(); load();
    } catch (e: any) { say(e.message); }
    setBusy(''); if (file.current) file.current.value = '';
  }

  if (err) return <p className="err">{err}</p>;
  if (!data) return <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Lecture des annuaires…</p>;
  const valid = form && (form.firstname || form.lastname || form.company).trim() && (form.number || form.mobile).trim();

  return (
    <div className="abk">
      <aside className="abl">
        <div className="abi"><span className="ni"><Users size={16} /></span><span className="nt"><b>Collaborateurs</b><small>{data.users ?? '?'} personnes</small></span></div>
        <h3 aria-level={2} className="sub3">Annuaires partagés</h3>
        <div className="stg abs">{data.books.map((b) => (
          <button key={b.uuid} className={`abb ${sel === b.uuid ? 'on' : ''}`} onClick={() => setSel(b.uuid)}>
            <span className="ni"><BookUser size={16} /></span><span className="nt"><b>{b.name}</b><small>{b.count ?? '?'} contact{(b.count ?? 0) > 1 ? 's' : ''}{b.onPhones ? ' · sur les postes' : ' · pas encore sur les postes'}</small></span></button>))}
          {data.books.length === 0 && <p className="mute">Aucun annuaire partagé pour l’instant.</p>}
        </div>
        {bookForm && (<Sheet title="Nouvel annuaire" width={460} onClose={() => setBookForm(null)}>
          <form className="abf acf" onSubmit={saveBook}>
            <input className="in" autoFocus maxLength={80} placeholder="Nom de l’annuaire" value={bookForm.name} onChange={(e) => setBookForm({ ...bookForm, name: e.target.value })} aria-label="Nom de l’annuaire" />
            <input className="in" maxLength={200} placeholder="Description (facultatif)" value={bookForm.description} onChange={(e) => setBookForm({ ...bookForm, description: e.target.value })} aria-label="Description" />
            <div className="acfa"><button type="button" className="btn ghost sm2" onClick={() => setBookForm(null)}>Annuler</button><button className="btn pri sm2" disabled={!bookForm.name.trim() || busy === 'book'}>{busy === 'book' ? <Loader2 size={14} className="spin" /> : null}{bookForm.uuid ? 'Renommer' : 'Créer'}</button></div>
          </form></Sheet>)}
        {data.books.length > 0 && <button className="btn sm2" onClick={() => setBookForm({ name: '', description: '' })}><Plus size={14} />Nouvel annuaire</button>}
      </aside>

      <section className="abm">
        {!book ? <div className="mute abm0"><p>Crée un annuaire pour y ajouter des contacts.</p><button className="btn pri" onClick={() => setBookForm({ name: '', description: '' })}><Plus size={14} />Nouvel annuaire</button></div> : (<>
          <div className="abh">
            <div><h3 aria-level={2}>{book.name}</h3>{book.description && <p className="mute">{book.description}</p>}</div>
            <span className="abha">
              <button className="ico" onClick={() => setBookForm({ uuid: book.uuid, name: book.name, description: book.description })} aria-label="Renommer l’annuaire"><Pencil size={15} /></button>
              <button className="ico" onClick={() => delBook(book)} aria-label="Supprimer l’annuaire"><Trash2 size={15} /></button>
            </span>
          </div>
          <div className="abt">
            <label className="srch"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, société, numéro" aria-label="Rechercher un contact" /></label>
            <button className="btn pri sm2" onClick={() => setForm({ ...EMPTY })}><Plus size={14} />Ajouter un contact</button>
            <span className="hlph"><button className="btn sm2" disabled={busy === 'imp'} onClick={() => file.current?.click()}>{busy === 'imp' ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}Importer un CSV</button>
              <Help label="Format du fichier CSV" text="Colonnes reconnues : Prénom, Nom, Société, Téléphone, Mobile, E-mail. Séparateur ; ou ,." /></span>
            <a className="btn ghost sm2" href={`/api${base}/${book.uuid}/export`}><Download size={14} />Exporter</a>
            <input ref={file} type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
          </div>
          {rep && (<div className={`abr ${rep.ignored ? 'warn' : ''}`}><b>{rep.created} importé{rep.created > 1 ? 's' : ''}{rep.ignored ? `, ${rep.ignored} ligne${rep.ignored > 1 ? 's' : ''} ignorée${rep.ignored > 1 ? 's' : ''}` : ''}</b>
            {rep.errors.slice(0, 6).map((e) => <small key={e.line}>Ligne {e.line} : {e.error}</small>)}<button className="ico" onClick={() => setRep(null)} aria-label="Fermer"><X size={14} /></button></div>)}

          {form && (
            <Sheet title={(form as any).id ? 'Modifier le contact' : 'Nouveau contact'} onClose={() => setForm(null)}><form className="acf abcf" onSubmit={saveContact}>
              {([['firstname', 'Prénom'], ['lastname', 'Nom'], ['company', 'Société'], ['number', 'Téléphone'], ['mobile', 'Mobile'], ['email', 'E-mail']] as const).map(([k, l]) => (
                <label className="fl" key={k}><span>{l}</span><input className="in" value={form[k]} maxLength={k === 'number' || k === 'mobile' ? 40 : 120} type={k === 'email' ? 'email' : 'text'} inputMode={k === 'number' || k === 'mobile' ? 'tel' : undefined} onChange={(e) => setForm({ ...form, [k]: e.target.value })} autoFocus={k === 'firstname'} /></label>))}
              <div className="acfa"><button type="button" className="btn ghost" onClick={() => setForm(null)}>Annuler</button><button className="btn pri" disabled={!valid || busy === 'c'}>{busy === 'c' ? <Loader2 size={15} className="spin" /> : null}{form.id ? 'Enregistrer' : 'Ajouter'}</button></div>
            </form></Sheet>)}

          {!list ? <p className="loading"><span className="spin" style={{ display: 'inline-grid' }}><Loader2 size={16} /></span>Chargement…</p> : list.items.length === 0 ? <p className="mute">{q ? 'Aucun contact ne correspond.' : 'Aucun contact dans cet annuaire.'}</p> : (
            <div className="stg abc">{list.items.map((c) => (
              <div className="abcr" key={c.id}>
                <span className={`av ${hueOf(c.display_name)}`}>{iniOf(c.display_name)}</span>
                <span className="t"><b>{c.display_name}</b>{c.email && <small>{c.email}</small>}</span>
                <span className="nums">{c.number && <span className="mono"><Phone size={13} />{c.number}</span>}{c.mobile && <span className="mono"><Smartphone size={13} />{c.mobile}</span>}</span>
                <span className="acts"><button className="ico" onClick={() => setForm({ ...EMPTY, ...c })} aria-label={`Modifier ${c.display_name}`}><Pencil size={15} /></button><button className="ico" disabled={busy === c.id} onClick={() => delContact(c)} aria-label={`Supprimer ${c.display_name}`}><Trash2 size={15} /></button></span>
              </div>))}
              {list.filtered > list.items.length && <p className="mute">{list.items.length} affichés sur {list.filtered} : précise la recherche.</p>}
            </div>)}
        </>)}
      </section>
    </div>
  );
}
