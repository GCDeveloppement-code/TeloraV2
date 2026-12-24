import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { ClientsService } from '../clients/clients.service';
import { AdminService, gcOnly } from '../settings/admin.service';
import { ConfigService } from './config.service';
import { applyTemplate, checkTemplates, type Person, templates, toTemplate } from './templates';
import { numbering, type Numbering } from './wazo-ranges';

const tag = () => randomBytes(4).toString('hex');
const clean = <T>(f: () => T): T => { try { return f(); } catch (e) { throw new BadRequestException((e as Error).message); } };

// Modèles d'installation (équipes GC). La liste se règle dans Admin (clients.templates).
@Injectable()
export class TemplatesService {
  constructor(private cfg: ConfigService, private clients: ClientsService, private admin: AdminService, private audit: AuditService) {}

  list(u: AuthUser) { gcOnly(u); return templates(); }

  async apply(u: AuthUser, id: string, b: { template: string; people: Person[]; wire: boolean }, ip: string) {
    gcOnly(u);
    const T = templates().find((t) => t.id === b.template);
    if (!T) throw new NotFoundException('Modèle introuvable : recharge la page');
    const c = await this.clients.get(u, id), { published, draft, defaults } = await this.cfg.get(u, id);
    const from = Number((((c.meta as any)?.numbering as Numbering | undefined) ?? numbering()).user[0]);
    const data = clean(() => applyTemplate(T, draft ?? published, { client: c.name, mainNumber: c.mainNumber, people: b.people, wire: b.wire, from, defaults, tag: tag() }));
    await this.cfg.saveDraft(u, id, data);
    await this.audit.log({ actorId: u.id, actorName: u.name, action: `Modèle « ${T.l} » posé dans le brouillon`, clientId: c.id, ip });
    return { ok: true, name: T.l };
  }

  // Crée un modèle à partir de ce qu'on voit chez le client (brouillon compris), ou remplace le modèle choisi.
  async save(u: AuthUser, id: string, b: { name: string; replace?: string }, ip: string) {
    gcOnly(u);
    const { published, draft } = await this.cfg.get(u, id), list = templates();
    const old = b.replace ? list.find((t) => t.id === b.replace) : undefined;
    if (b.replace && !old) throw new NotFoundException('Modèle introuvable : recharge la page');
    const { tpl, dropped } = toTemplate(draft ?? published, old?.id ?? `m-${tag()}`, b.name.trim());
    await this.admin.save(u, { 'clients.templates': clean(() => checkTemplates(old ? list.map((t) => (t === old ? tpl : t)) : [...list, tpl])) }, {}, undefined, ip);
    return { id: tpl.id, dropped };
  }
}
