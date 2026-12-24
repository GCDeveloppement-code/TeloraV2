import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import { audioInfo, MAX_STORED, toAsteriskWav, wavInfo } from './audio';

export interface SoundFile { f: string; fmt: string; dur: number | null; ok: boolean; err?: string }
// Un fichier tel que rangé dans Wazo : ext vide pour un fichier sans extension.
interface Item { f: string; base: string; ext: string; lang?: string }
interface Snd { kind: 'moh' | 'ann'; key: string; cat: string; tenant: string; name: string; items: Item[] }

// Formats bruts de la téléphonie : Asterisk les lit, un navigateur non.
const NATIVE = new Set(['gsm', 'ulaw', 'ul', 'alaw', 'al', 'pcm', 'g722', 'g729', 'g723', 'sln', 'sln16', 'sln32', 'sln48', 'wav16', 'siren7', 'siren14', 'ilbc']);
const enc = encodeURIComponent;
const split = (f: string) => { const m = /^(.+)\.([A-Za-z0-9]+)$/.exec(f); return m ? { base: m[1], ext: m[2].toLowerCase() } : { base: f, ext: '' }; };
const cleanName = (n: string) => n.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60);

// Musiques d'attente et annonces : effet immédiat (un fichier n'a pas de sens en brouillon).
@Injectable()
export class SoundsService {
  constructor(private wazo: WazoService, private audit: AuditService, private clients: ClientsService) {}

  // sid : « m:<uuid> » (musique d'attente) ou « s:<catégorie>/<nom> » (annonce).
  private async find(user: AuthUser, id: string, sid: string): Promise<{ c: any; s: Snd }> {
    const c = await this.clients.get(user, id), tenant = c.wazoTenantUuid;
    const moh = /^m:([0-9a-f-]{36})$/i.exec(sid), ann = /^s:([A-Za-z0-9][\w.-]*)\/([^/\\]{1,200})$/.exec(sid);
    if (moh) {
      const m = await this.wazo.get<any>(`/confd/1.1/moh/${moh[1]}`, tenant);
      return { c, s: { kind: 'moh', key: m.uuid, cat: '', tenant, name: m.label || m.name, items: (m.files ?? []).map((x: any) => ({ f: x.name, ...split(x.name) })) } };
    }
    if (ann && !ann[2].includes('..')) {
      const cat = await this.wazo.get<any>(`/confd/1.1/sounds/${enc(ann[1])}`, tenant);
      const file = (cat.files ?? []).find((x: any) => x.name === ann[2]);
      if (!file) throw new NotFoundException('Ce son n’existe plus dans Wazo');
      // Wazo appelle « slin » un fichier .wav.
      const items: Item[] = (file.formats ?? []).map((x: any) => { const ext = x.format === 'slin' ? 'wav' : x.format ?? ''; return { f: `${x.language ? `${x.language}/` : ''}${file.name}${ext ? `.${ext}` : ''}`, base: file.name, ext, lang: x.language || undefined }; });
      return { c, s: { kind: 'ann', key: file.name, cat: ann[1], tenant, name: file.name.replace(/[-_]/g, ' '), items } };
    }
    throw new BadRequestException('Son inconnu');
  }

  private path(s: Snd, i: Item, write = false) {
    if (s.kind === 'moh') return `/confd/1.1/moh/${s.key}/files/${enc(i.f)}`;
    const q = new URLSearchParams(); if (i.lang) q.set('language', i.lang);
    if (!write && i.ext) q.set('format', i.ext === 'wav' ? 'slin' : i.ext);
    return `/confd/1.1/sounds/${enc(s.cat)}/files/${enc(write ? `${i.base}.wav` : i.base)}${q.size ? `?${q}` : ''}`;
  }
  private async load(s: Snd, i: Item) { return (await this.wazo.download(this.path(s, i), s.tenant)).body; }

  // Écrit le WAV à la place d'un fichier : même nom, donc rien à rebrancher ; l'ancien format est retiré ensuite.
  private async write(s: Snd, i: Item, wav: Buffer) {
    const to = { ...i, f: s.kind === 'moh' ? `${i.base}.wav` : i.f, ext: 'wav' };
    await this.wazo.raw('PUT', this.path(s, to, true), wav, s.tenant);
    if (i.ext !== 'wav' && i.ext) await this.wazo.call('DELETE', this.path(s, i), { tenant: s.tenant });
  }

  private item(s: Snd, f: string) {
    const i = f ? s.items.find((x) => x.f === f) : s.items[0];
    if (!i) throw new NotFoundException(s.items.length ? 'Ce fichier n’existe plus dans Wazo' : 'Aucun fichier dans ce son : ajoute-en un avec « Remplacer »');
    return i;
  }

  async info(user: AuthUser, id: string, sid: string): Promise<{ files: SoundFile[] }> {
    const { s } = await this.find(user, id, sid);
    const files: SoundFile[] = [];
    // L'un après l'autre : chaque fichier est lu en entier, une musique peut en compter plusieurs.
    for (const i of s.items.slice(0, 20)) {
      if (NATIVE.has(i.ext)) { files.push({ f: i.f, fmt: `${i.ext.toUpperCase()} (format téléphonie)`, dur: null, ok: true, err: 'Pas d’écoute possible dans Telora pour ce format' }); continue; }
      try {
        const a = await audioInfo(await this.load(s, i));
        files.push({ f: i.f, fmt: a.fmt, dur: a.dur, ok: a.ok && i.ext === 'wav' });
      } catch (e) { files.push({ f: i.f, fmt: '', dur: null, ok: false, err: (e as Error).message }); }
    }
    return { files };
  }

  // Écoute : un WAV PCM part tel quel, le reste est converti pour le navigateur.
  async audio(user: AuthUser, id: string, sid: string, f: string): Promise<Buffer> {
    const { s } = await this.find(user, id, sid), i = this.item(s, f);
    if (NATIVE.has(i.ext)) throw new BadRequestException('Pas d’écoute possible dans Telora pour ce format');
    const b = await this.load(s, i);
    return wavInfo(b) ? b : (await toAsteriskWav(b, MAX_STORED)).wav;
  }

  async add(user: AuthUser, id: string, kind: string, name: string, file: Buffer, ip: string) {
    const c = await this.clients.get(user, id), t = c.wazoTenantUuid;
    if (kind !== 'moh' && kind !== 'ann') throw new BadRequestException('Choisis Annonce ou Musique d’attente');
    name = name.trim().slice(0, 120); const clean = cleanName(name);
    if (!/[A-Za-z0-9]/.test(clean)) throw new BadRequestException('Donne un nom avec au moins une lettre ou un chiffre');
    if (!Buffer.isBuffer(file) || !file.length) throw new BadRequestException('Fichier vide');
    if (kind === 'ann') {
      const cat = await this.wazo.get<any>('/confd/1.1/sounds', t).then((r) => (r?.items ?? []).find((x: any) => x.name === 'telora'));
      if ((cat?.files ?? []).some((x: any) => x.name === clean)) throw new ConflictException('Une annonce porte déjà ce nom : change-le, ou ouvre-la et choisis « Remplacer »');
      const r = await toAsteriskWav(file);
      if (!cat) await this.wazo.post('/confd/1.1/sounds', { name: 'telora' }, t);
      await this.wazo.raw('PUT', `/confd/1.1/sounds/telora/files/${enc(clean)}.wav`, r.wav, t);
      await this.done(user, c, `Son ajouté : ${name}`, ip);
      return { id: `s:telora/${clean}`, from: r.from, dur: r.dur };
    }
    const r = await toAsteriskWav(file);
    const m = await this.wazo.post<any>('/confd/1.1/moh', { label: name, mode: 'files' }, t);
    try { await this.wazo.raw('PUT', `/confd/1.1/moh/${m.uuid}/files/${enc(clean)}.wav`, r.wav, t); }
    // Pas de musique vide laissée derrière un envoi refusé.
    catch (e) { await this.wazo.call('DELETE', `/confd/1.1/moh/${m.uuid}`, { tenant: t }).catch(() => undefined); throw e; }
    await this.done(user, c, `Son ajouté : ${name}`, ip);
    return { id: `m:${m.uuid}`, from: r.from, dur: r.dur };
  }

  async replace(user: AuthUser, id: string, sid: string, f: string, file: Buffer, ip: string) {
    const { c, s } = await this.find(user, id, sid);
    if (!Buffer.isBuffer(file) || !file.length) throw new BadRequestException('Fichier vide');
    const i = s.items.length || f ? this.item(s, f) : { f: 'son.wav', base: 'son', ext: 'wav' };
    const r = await toAsteriskWav(file);
    await this.write(s, i, r.wav);
    await this.done(user, c, `Son remplacé : ${s.name}`, ip);
    return { id: sid, from: r.from, dur: r.dur };
  }

  // Sons déjà rangés dans Wazo dans un format que la téléphonie ne lit pas.
  async convert(user: AuthUser, id: string, sid: string, ip: string) {
    const { c, s } = await this.find(user, id, sid);
    let n = 0;
    for (const i of s.items) {
      if (NATIVE.has(i.ext)) continue;
      const b = await this.load(s, i);
      if (i.ext === 'wav' && wavInfo(b)?.ok) continue;
      try { await this.write(s, i, (await toAsteriskWav(b, MAX_STORED)).wav); n++; }
      catch (e) { throw e instanceof HttpException && s.items.length > 1 ? new BadRequestException(`${i.f} : ${e.message}`) : e; }
    }
    if (n) await this.done(user, c, `Son converti : ${s.name}`, ip);
    return { converted: n };
  }

  async remove(user: AuthUser, id: string, sid: string, ip: string) {
    const { c, s } = await this.find(user, id, sid);
    await this.wazo.call('DELETE', s.kind === 'moh' ? `/confd/1.1/moh/${s.key}` : `/confd/1.1/sounds/${enc(s.cat)}/files/${enc(s.key)}`, { tenant: s.tenant });
    await this.done(user, c, `Son supprimé : ${s.name}`, ip);
    return { ok: true };
  }

  private done(user: AuthUser, c: { id: string }, action: string, ip: string) { return this.audit.log({ actorId: user.id, actorName: user.name, action, clientId: c.id, ip }); }
}
