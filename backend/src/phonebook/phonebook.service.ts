import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';

// Annuaires téléphoniques d'un client (wazo-dird). Un annuaire Telora, c'est :
//  1. un « phonebook » dird dans le tenant du client (les contacts) ;
//  2. une source dird qui le rend cherchable ;
//  3. cette source ajoutée au profil « default » du tenant : les postes la
//     voient dans leur touche Annuaire, et le nom s'affiche sur un appel entrant.
// Les contacts ont des champs fixes ; Telora calcule display_name et les
// numéros au format international pour que la recherche inverse trouve
// l'appelant quel que soit le format que présente l'opérateur.

export interface ContactIn { firstname?: string; lastname?: string; company?: string; number?: string; mobile?: string; email?: string }
const FIELDS = ['firstname', 'lastname', 'company', 'number', 'mobile', 'email'] as const;
const SOURCE = (book: string) => `telora_${book}`;
type Ctx = { id: string; t: string; user: AuthUser; ip: string };

// Numéro français vers le format international : 02 41 87 30 12 -> +33241873012.
export function e164(n: string) {
  const d = n.replace(/[^\d+]/g, '');
  if (!d) return '';
  if (d.startsWith('+')) return d;
  if (d.startsWith('00')) return '+' + d.slice(2);
  if (/^0\d{9}$/.test(d)) return '+33' + d.slice(1);
  return d;
}
export function clean(c: ContactIn) {
  const o: Record<string, string> = {};
  for (const f of FIELDS) o[f] = String(c[f] ?? '').trim().slice(0, 200);
  o.number = o.number.replace(/[^\d+ ().-]/g, '');
  o.mobile = o.mobile.replace(/[^\d+ ().-]/g, '');
  if (!o.firstname && !o.lastname && !o.company) throw new BadRequestException('Il faut au moins un nom ou une société');
  if (!o.number && !o.mobile) throw new BadRequestException('Il faut au moins un numéro');
  if (o.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.email)) throw new BadRequestException(`Adresse e-mail invalide : ${o.email}`);
  const name = `${o.firstname} ${o.lastname}`.trim();
  o.display_name = name ? (o.company ? `${name} (${o.company})` : name) : o.company;
  o.number_e164 = e164(o.number);
  o.mobile_e164 = e164(o.mobile);
  return o;
}

// Lecture d'un CSV d'Excel ou d'un export : séparateur ; ou , détecté, guillemets gérés.
const HEAD: Record<string, (typeof FIELDS)[number]> = {
  prenom: 'firstname', firstname: 'firstname', 'first name': 'firstname',
  nom: 'lastname', lastname: 'lastname', 'last name': 'lastname', 'nom de famille': 'lastname',
  societe: 'company', entreprise: 'company', company: 'company', organisation: 'company',
  telephone: 'number', tel: 'number', numero: 'number', number: 'number', phone: 'number', fixe: 'number', 'telephone fixe': 'number',
  mobile: 'mobile', portable: 'mobile', 'telephone mobile': 'mobile', gsm: 'mobile',
  email: 'email', 'e-mail': 'email', mail: 'email', courriel: 'email',
};
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z -]/g, '').trim();
export function parseCsv(text: string): ContactIn[] {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [h, ...data] = rows.filter((r) => r.some((c) => c.trim()));
  if (!h) throw new BadRequestException('Fichier vide');
  const cols = h.map((c) => HEAD[norm(c)]);
  if (!cols.some((c) => c === 'number' || c === 'mobile')) throw new BadRequestException('Colonnes non reconnues : il faut au moins une colonne Téléphone ou Mobile (et Nom, Prénom ou Société)');
  return data.map((r) => { const o: ContactIn = {}; cols.forEach((c, i) => { if (c && r[i] !== undefined) o[c] = r[i]; }); return o; });
}
const csvCell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

@Injectable()
export class PhonebookService {
  private log = new Logger('Annuaire');
  constructor(private wazo: WazoService, private audit: AuditService, private clients: ClientsService) {}

  private async ctx(user: AuthUser, id: string, ip = ''): Promise<Ctx> {
    const c = (await this.clients.get(user, id)) as any; // 404 si le client n'est pas dans son périmètre
    return { id: c.id, t: c.wazoTenantUuid, user, ip };
  }
  private log2(x: Ctx, action: string, target: string, after?: unknown) {
    return this.audit.log({ actorId: x.user.id, actorName: x.user.name, action, target, clientId: x.id, ip: x.ip, after });
  }
  private D = (p: string) => `/dird/0.1${p}`;
  // Un annuaire n'est accessible que s'il appartient au tenant du client (dird filtre par Wazo-Tenant).
  private async book(x: Ctx, uuid: string) {
    if (!/^[0-9a-f-]{36}$/.test(uuid)) throw new NotFoundException();
    return this.wazo.get<any>(this.D(`/phonebooks/${uuid}`), x.t).catch(() => { throw new NotFoundException('Annuaire introuvable'); });
  }

  async list(user: AuthUser, id: string) {
    const x = await this.ctx(user, id);
    const [books, users] = await Promise.all([
      this.wazo.get<any>(this.D('/phonebooks?recurse=false'), x.t).then((r) => r?.items ?? []),
      this.wazo.get<any>('/confd/1.1/users?recurse=false&limit=1', x.t).then((r) => r?.total ?? 0).catch(() => null),
    ]);
    const prof = await this.profile(x).catch(() => null);
    const live = new Set<string>(prof ? prof.services?.lookup?.sources?.map((s: any) => s.uuid) ?? [] : []);
    const sources = await this.sources(x).catch(() => [] as any[]);
    const out = await Promise.all(books.map(async (b: any) => {
      const r = await this.wazo.get<any>(this.D(`/phonebooks/${b.uuid}/contacts?limit=1`), x.t).catch(() => null);
      const src = sources.find((s: any) => s.phonebook_uuid === b.uuid);
      return { uuid: b.uuid, name: b.name, description: b.description ?? '', count: r?.total ?? null, onPhones: !!src && live.has(src.uuid) };
    }));
    return { users, books: out.sort((a: any, b: any) => a.name.localeCompare(b.name, 'fr')) };
  }

  private async profile(x: Ctx) {
    const p = (await this.wazo.get<any>(this.D('/profiles?name=default&recurse=false'), x.t))?.items?.[0];
    if (!p) throw new BadRequestException('Profil d’annuaire « default » absent de ce client dans Wazo');
    return p;
  }
  private async sources(x: Ctx) { return (await this.wazo.get<any>(this.D('/backends/phonebook/sources?recurse=false'), x.t))?.items ?? []; }

  // Rend l'annuaire visible sur les postes et pour l'affichage du nom des appelants.
  private async publish(x: Ctx, bookUuid: string, name: string) {
    let src = (await this.sources(x)).find((s: any) => s.phonebook_uuid === bookUuid);
    if (!src) src = await this.wazo.post<any>(this.D('/backends/phonebook/sources'), {
      name: SOURCE(bookUuid), phonebook_uuid: bookUuid,
      searched_columns: ['display_name', 'firstname', 'lastname', 'company', 'number', 'mobile'],
      first_matched_columns: ['number', 'number_e164', 'mobile', 'mobile_e164'],
      format_columns: { name: '{display_name}', reverse: '{display_name}', phone: '{number}', phone_mobile: '{mobile}', email: '{email}', firstname: '{firstname}', lastname: '{lastname}' },
    }, x.t);
    const p = await this.profile(x);
    const add = (l?: { uuid: string }[]) => (l?.some((s) => s.uuid === src.uuid) ? l : [...(l ?? []), { uuid: src.uuid }]);
    const services = { ...p.services, lookup: { ...(p.services.lookup ?? {}), sources: add(p.services.lookup?.sources) }, reverse: { ...(p.services.reverse ?? {}), sources: add(p.services.reverse?.sources) }, favorites: { ...(p.services.favorites ?? {}), sources: add(p.services.favorites?.sources) } };
    await this.wazo.put(this.D(`/profiles/${p.uuid}`), { name: p.name, display: p.display, services }, x.t);
    this.log.log(`Annuaire ${name} publié sur les postes`);
  }
  private async unpublish(x: Ctx, bookUuid: string) {
    const src = (await this.sources(x)).find((s: any) => s.phonebook_uuid === bookUuid);
    if (!src) return;
    const p = await this.profile(x).catch(() => null);
    if (p) {
      const rm = (l?: { uuid: string }[]) => (l ?? []).filter((s) => s.uuid !== src.uuid);
      const services = Object.fromEntries(Object.entries<any>(p.services).map(([k, v]) => [k, { ...v, sources: rm(v.sources) }]));
      await this.wazo.put(this.D(`/profiles/${p.uuid}`), { name: p.name, display: p.display, services }, x.t);
    }
    await this.wazo.del(this.D(`/backends/phonebook/sources/${src.uuid}`), x.t);
  }

  // Combinés sans fil : les collègues (nom et numéro de poste) rejoignent l'annuaire « Collègues »,
  // visible sur les postes par la touche Annuaire. Ne recrée pas un contact déjà présent.
  async addColleagues(user: AuthUser, id: string, ip: string) {
    const x = await this.ctx(user, id, ip);
    const NAME = 'Collègues';
    let book = (await this.wazo.get<any>(this.D('/phonebooks?recurse=false'), x.t).then((r) => r?.items ?? [])).find((b: any) => b.name === NAME);
    if (!book) { await this.create(user, id, { name: NAME, description: 'Collègues du site, ajoutés depuis les touches du poste' }, ip); book = (await this.wazo.get<any>(this.D('/phonebooks?recurse=false'), x.t).then((r) => r?.items ?? [])).find((b: any) => b.name === NAME); }
    if (!book) throw new BadRequestException('Annuaire des collègues introuvable');
    const have = new Set<string>();
    for (let off = 0; off < 2000; off += 200) {
      const r = await this.contacts(user, id, book.uuid, { limit: 200, offset: off });
      for (const c of r.items) have.add(String(c.number).replace(/\D/g, ''));
      if (off + 200 >= r.total) break;
    }
    const seen = new Set<string>(); const added: string[] = [];
    for (const p of await this.clients.postes(user, id)) {
      const ext = String(p.ext ?? '').replace(/\D/g, '');
      if (!ext || !p.who || have.has(ext) || seen.has(ext)) continue;
      seen.add(ext);
      const [firstname, ...rest] = p.who.split(' ');
      await this.addContact(user, id, book.uuid, { firstname, lastname: rest.join(' '), number: ext }, ip);
      added.push(p.who);
    }
    return { ajoutes: added.length, total: have.size + added.length };
  }

  async create(user: AuthUser, id: string, b: { name: string; description?: string }, ip: string) {
    const x = await this.ctx(user, id, ip);
    const name = b.name.trim();
    const r = await this.wazo.post<any>(this.D('/phonebooks'), { name, description: b.description?.trim() ?? '' }, x.t);
    try { await this.publish(x, r.uuid, name); }
    catch (e) { await this.log2(x, 'Annuaire créé mais pas visible sur les postes', name, { erreur: (e as Error).message }); throw e; }
    await this.log2(x, 'Annuaire créé', name);
    return this.list(user, id);
  }
  async update(user: AuthUser, id: string, uuid: string, b: { name: string; description?: string }, ip: string) {
    const x = await this.ctx(user, id, ip); const cur = await this.book(x, uuid);
    await this.wazo.put(this.D(`/phonebooks/${uuid}`), { name: b.name.trim(), description: b.description?.trim() ?? '' }, x.t);
    await this.publish(x, uuid, b.name);
    await this.log2(x, 'Annuaire modifié', b.name.trim(), { avant: cur.name });
    return this.list(user, id);
  }
  async remove(user: AuthUser, id: string, uuid: string, ip: string) {
    const x = await this.ctx(user, id, ip); const cur = await this.book(x, uuid);
    await this.unpublish(x, uuid);
    await this.wazo.del(this.D(`/phonebooks/${uuid}`), x.t);
    await this.log2(x, 'Annuaire supprimé', cur.name);
    return this.list(user, id);
  }

  async contacts(user: AuthUser, id: string, uuid: string, q: { search?: string; offset?: number; limit?: number }) {
    const x = await this.ctx(user, id); await this.book(x, uuid);
    const p = new URLSearchParams({ limit: String(Math.min(q.limit ?? 50, 200)), offset: String(q.offset ?? 0), order: 'lastname', direction: 'asc' });
    if (q.search?.trim()) p.set('search', q.search.trim().slice(0, 80));
    const r = await this.wazo.get<any>(this.D(`/phonebooks/${uuid}/contacts?${p}`), x.t);
    return { total: r?.total ?? 0, filtered: r?.filtered ?? r?.total ?? 0, items: (r?.items ?? []).map((c: any) => ({ id: c.id, ...Object.fromEntries(FIELDS.map((f) => [f, c[f] ?? ''])), display_name: c.display_name ?? '' })) };
  }
  async addContact(user: AuthUser, id: string, uuid: string, c: ContactIn, ip: string) {
    const x = await this.ctx(user, id, ip); const b = await this.book(x, uuid); const o = clean(c);
    const r = await this.wazo.post<any>(this.D(`/phonebooks/${uuid}/contacts`), o, x.t);
    await this.log2(x, 'Contact ajouté', `${o.display_name} dans ${b.name}`);
    return { id: r?.id, ...o };
  }
  async updateContact(user: AuthUser, id: string, uuid: string, cid: string, c: ContactIn, ip: string) {
    const x = await this.ctx(user, id, ip); const b = await this.book(x, uuid); const o = clean(c);
    if (!/^[\w-]{1,64}$/.test(cid)) throw new NotFoundException();
    await this.wazo.put(this.D(`/phonebooks/${uuid}/contacts/${cid}`), o, x.t);
    await this.log2(x, 'Contact modifié', `${o.display_name} dans ${b.name}`);
    return { id: cid, ...o };
  }
  async removeContact(user: AuthUser, id: string, uuid: string, cid: string, ip: string) {
    const x = await this.ctx(user, id, ip); const b = await this.book(x, uuid);
    if (!/^[\w-]{1,64}$/.test(cid)) throw new NotFoundException();
    const cur = await this.wazo.get<any>(this.D(`/phonebooks/${uuid}/contacts/${cid}`), x.t).catch(() => null);
    await this.wazo.del(this.D(`/phonebooks/${uuid}/contacts/${cid}`), x.t);
    await this.log2(x, 'Contact supprimé', `${cur?.display_name ?? cid} dans ${b.name}`);
    return { ok: true };
  }

  // Import : Telora lit le fichier, vérifie chaque ligne, puis envoie un CSV propre à Wazo.
  async importCsv(user: AuthUser, id: string, uuid: string, raw: Buffer, ip: string) {
    const x = await this.ctx(user, id, ip); const b = await this.book(x, uuid);
    if (!raw?.length) throw new BadRequestException('Fichier vide');
    let text = raw.toString('utf8');
    if (text.includes('�')) text = raw.toString('latin1'); // export Excel en Windows-1252
    const rows = parseCsv(text);
    if (rows.length > 5000) throw new BadRequestException('5 000 contacts au plus par import');
    const ok: Record<string, string>[] = []; const errors: { line: number; error: string }[] = [];
    rows.forEach((r, i) => { try { ok.push(clean(r)); } catch (e) { errors.push({ line: i + 2, error: (e as Error).message }); } });
    if (ok.length) {
      const cols = Object.keys(ok[0]);
      const csv = [cols.join(','), ...ok.map((o) => cols.map((c) => (/[,"\n]/.test(o[c]) ? `"${o[c].replace(/"/g, '""')}"` : o[c])).join(','))].join('\n');
      await this.wazo.raw('POST', this.D(`/phonebooks/${uuid}/contacts/import`), Buffer.from(csv, 'utf8'), x.t, 'text/csv; charset=utf-8');
    }
    await this.log2(x, 'Contacts importés', `${ok.length} dans ${b.name}`, { ignores: errors.length });
    return { created: ok.length, errors: errors.slice(0, 50), ignored: errors.length };
  }
  async exportCsv(user: AuthUser, id: string, uuid: string) {
    const x = await this.ctx(user, id); const b = await this.book(x, uuid);
    const items: any[] = [];
    for (let off = 0; ; off += 500) {
      const r = await this.wazo.get<any>(this.D(`/phonebooks/${uuid}/contacts?limit=500&offset=${off}&order=lastname`), x.t);
      items.push(...(r?.items ?? [])); if ((r?.items ?? []).length < 500) break;
    }
    const head = 'Prénom;Nom;Société;Téléphone;Mobile;E-mail';
    const lines = items.map((c) => FIELDS.map((f) => csvCell(String(c[f] ?? ''))).join(';'));
    return { name: `${b.name}.csv`.replace(/[^\p{L}\p{N} ._-]/gu, '_'), body: '﻿' + [head, ...lines].join('\r\n') };
  }
}

