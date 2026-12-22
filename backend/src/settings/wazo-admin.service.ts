import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { FEAT } from '../ops/ops.service';
import { WazoService } from '../wazo/wazo.service';
import { AdminService, gcOnly } from './admin.service';
import { checkOpt, checkSection, joinExten, lockedWhy, SECTIONS, sectionOf, type Section, splitExten } from './server.catalog';

const FEATURES = '/confd/1.1/extensions/features';
// Libellés propres à la page Admin (codes rarement montrés chez un client).
const MORE: Record<string, string> = {
  autoprov: 'Associer un poste', enablevmslt: 'Activer la messagerie d’un numéro', groupmemberjoin: 'Entrer dans un groupe', groupmemberleave: 'Sortir d’un groupe', groupmembertoggle: 'Entrer ou sortir d’un groupe',
  phonestatus: 'État du poste', phoneprogfunckey: 'Touches programmables', vmboxmsgslt: 'Laisser un message dans une boîte', vmboxpurgeslt: 'Vider une boîte', vmboxslt: 'Consulter une boîte', vmuserslt: 'Consulter la messagerie d’un utilisateur', vmuserpurgeslt: 'Vider la messagerie d’un utilisateur',
};
type Feature = { uuid?: string; id?: number; feature: string; exten: string; enabled?: boolean };

// Réglages du serveur Wazo communs à tous les clients : codes de service et sections générales
// d'Asterisk. Appels sans client (Wazo-Tenant) : Wazo les réserve au compte principal.
@Injectable()
export class WazoAdminService {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private wazo: WazoService, private audit: AuditService, private admin: AdminService) {}

  // Wazo remplace toute la section : deux écritures ne doivent pas se croiser.
  private serial<T>(f: () => Promise<T>): Promise<T> { const p = this.queue.then(f, f); this.queue = p.catch(() => undefined); return p; }
  private async trace<T>(u: AuthUser, action: string, target: string, ip: string, before: unknown, after: unknown, f: () => Promise<T>): Promise<T> {
    try { const r = await f(); await this.audit.log({ actorId: u.id, actorName: u.name, action, target, ip, before, after }); return r; }
    catch (e) { await this.audit.log({ actorId: u.id, actorName: u.name, action, target, ip, ok: false, before, after: { demande: after, erreur: (e as Error).message } }); throw e; }
  }
  private check<T>(f: () => T): T { try { return f(); } catch (e) { throw new BadRequestException((e as Error).message); } }

  // ===== Codes de service =====
  private features = async () => (await this.wazo.get<{ items: Feature[] }>(FEATURES))?.items ?? [];
  private codeView = (f: Feature) => { const { code, rest } = splitExten(f.exten); return { id: String(f.uuid ?? f.id), k: f.feature, l: FEAT[f.feature] ?? MORE[f.feature] ?? f.feature, code, more: !!rest, enabled: f.enabled !== false }; };
  async codes(u: AuthUser) {
    gcOnly(u);
    const l = await this.features();
    const vm = l.find((f) => f.feature === 'vmusermsg'); if (vm) await this.admin.learnCodes({ vmusermsg: vm.exten });
    return { codes: l.map(this.codeView).sort((a, b) => a.code.localeCompare(b.code, 'fr', { numeric: true })) };
  }
  async setCode(u: AuthUser, id: string, b: { code: string; enabled: boolean }, ip: string) {
    gcOnly(u);
    return this.serial(async () => {
      const l = await this.features(); const f = l.find((x) => String(x.uuid ?? x.id) === id); if (!f) throw new NotFoundException('Code introuvable');
      const cur = this.codeView(f); const exten = b.code === cur.code ? f.exten : this.check(() => joinExten(b.code, splitExten(f.exten).rest));
      if (exten !== f.exten) { const o = l.map(this.codeView).find((x) => x.id !== id && x.code === b.code); if (o) throw new ConflictException(`Le ${b.code} sert déjà à « ${o.l} »`); }
      if (exten !== f.exten || b.enabled !== cur.enabled)
        await this.trace(u, 'Code de service modifié', cur.l, ip, { code: cur.code, actif: cur.enabled }, { code: b.code, actif: b.enabled }, () => this.wazo.put(`${FEATURES}/${encodeURIComponent(id)}`, { exten, enabled: b.enabled }));
      return this.codes(u);
    });
  }

  // ===== Sections générales d'Asterisk =====
  private async values(sec: Section): Promise<Record<string, string>> {
    const o = (await this.wazo.get<{ options: Record<string, string | null> }>(`/confd/1.1/asterisk/${sec.path}`))?.options ?? {};
    return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, String(v)]));
  }
  private async view(sec: Section) {
    const v = await this.values(sec); const known = new Set(sec.opts.map((o) => o.k));
    return { k: sec.k, l: sec.l, q: sec.q, opts: sec.opts.map((o) => ({ ...o, v: v[o.k] ?? null })),
      extra: Object.keys(v).filter((k) => !known.has(k)).sort().map((k) => ({ k, v: v[k], locked: lockedWhy(k) })) };
  }
  async server(u: AuthUser) {
    gcOnly(u);
    // Une section illisible (Wazo plus ancien) n'empêche pas de régler les autres.
    return { sections: await Promise.all(SECTIONS.map((s) => this.view(s).catch((e) => ({ k: s.k, l: s.l, opts: [], extra: [], err: (e as Error).message })))) };
  }
  async setSection(u: AuthUser, k: string, set: Record<string, unknown>, del: string[], ip: string) {
    gcOnly(u);
    const sec = sectionOf(k); if (!sec) throw new NotFoundException('Section inconnue');
    const want = this.check(() => Object.fromEntries(Object.entries(set).map(([x, v]) => [x, checkOpt(sec, x, v)])));
    for (const x of del) if (lockedWhy(x)) throw new BadRequestException(`${x} : verrouillé (${lockedWhy(x)})`);
    return this.serial(async () => {
      const cur = await this.values(sec); const next = { ...cur, ...want }; for (const x of del) delete next[x];
      const touched = [...new Set([...Object.keys(want), ...del])].filter((x) => cur[x] !== next[x]);
      if (!touched.length) return this.view(sec);
      this.check(() => checkSection(sec, next));
      if (sec.path.startsWith('pjsip/')) await this.sipKeys(sec, touched.filter((x) => next[x] !== undefined && !(x in cur)));
      const pick = (o: Record<string, string>) => Object.fromEntries(touched.map((x) => [x, o[x] ?? 'absent']));
      await this.trace(u, 'Serveur téléphonique modifié', sec.l, ip, pick(cur), pick(next), () => this.wazo.put(`/confd/1.1/asterisk/${sec.path}`, { options: next }));
      if (sec.k === 'transferts' && touched.includes('pickupexten')) await this.admin.learnCodes({ pickupexten: next.pickupexten ?? '*8' });
      return this.view(sec);
    });
  }
  // Un paramètre PJSIP inconnu d'Asterisk empêcherait tout le SIP de se charger : on vérifie avant.
  private async sipKeys(sec: Section, keys: string[]) {
    if (!keys.length) return;
    const doc = await this.wazo.get<Record<string, Record<string, unknown>>>('/confd/1.1/asterisk/pjsip/doc');
    const ok = doc?.[sec.path.split('/')[1]] ?? {};
    const ko = keys.find((x) => !Object.hasOwn(ok, x)); if (ko) throw new BadRequestException(`${ko} : paramètre SIP inconnu de ce serveur`);
  }
}
