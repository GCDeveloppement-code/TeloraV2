import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { DirectoryService, type Actor } from '../clients/directory.service';
import { readConfig } from '../config/wazo-config';
import type { Meta } from '../config/config.types';
import { convertPlans, type SynSite } from './synapse-plan';

export interface SyncClientInput {
  name: string; city: string; mainNumber?: string; internalNote?: string;
  partner: { synapseId: string; name: string; color?: string };
  sites: SynSite[];
}

const SYNAPSE: Actor = { id: null, name: 'Synapse', kind: 'GC' };
const COLORS = ['#C8323D', '#5B45C9', '#0E7F73', '#A86300', '#2F6FD6', '#B4367A', '#3E7D2B', '#7A3FC2'];
const okPlan = (p: any) => p && typeof p === 'object' && Array.isArray(p.blocs) && Array.isArray(p.liens) && p.ressources
  && ['postes', 'calendriers', 'annonces'].every((k) => Array.isArray(p.ressources[k]));

// Bouton « Telora » de Synapse : crée ou met à jour le partenaire et le client,
// puis dépose tout le plan d'appels en BROUILLON. Rien n'est écrit dans la
// téléphonie du client avant que le staging relise et clique « Publier ».
@Injectable()
export class SyncService {
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService, private dir: DirectoryService) {}
  private get db() { return this.prisma as PrismaService & { configDraft: any }; }

  async importClient(synapseId: string, b: SyncClientInput, ip: string) {
    for (const s of b.sites) if (!okPlan(s.plan)) throw new BadRequestException(`Plan d’appels du site « ${s.nom} » illisible`);

    // 1. Partenaire (repris par son identifiant Synapse, ou par son nom s'il a été créé à la main)
    let partner = await this.prisma.partner.findUnique({ where: { synapseId: b.partner.synapseId } });
    if (!partner) {
      const byName = await this.prisma.partner.findUnique({ where: { name: b.partner.name.trim() } });
      if (byName && !byName.synapseId) { await this.dir.updatePartner(SYNAPSE, byName.id, { synapseId: b.partner.synapseId }, ip); partner = byName; }
      else {
        const color = b.partner.color && /^#[0-9A-Fa-f]{6}$/.test(b.partner.color) ? b.partner.color : COLORS[b.partner.synapseId.length % COLORS.length];
        const r = await this.dir.createPartner(SYNAPSE, { name: b.partner.name, color, synapseId: b.partner.synapseId }, ip);
        partner = await this.prisma.partner.findUnique({ where: { id: r.id } });
      }
    }

    // 2. Client : créé avec son tenant Wazo, ou mis à jour
    let client = await this.prisma.client.findUnique({ where: { synapseId } });
    const created = !client;
    if (client) await this.dir.updateClient(SYNAPSE, client.id, { name: b.name, city: b.city, partnerId: partner!.id, ...(b.mainNumber !== undefined ? { mainNumber: b.mainNumber } : {}) }, ip);
    else {
      const r = await this.dir.createClient(SYNAPSE, { name: b.name, city: b.city, partnerId: partner!.id, mainNumber: b.mainNumber, internalNote: b.internalNote, synapseId }, ip);
      client = await this.prisma.client.findUnique({ where: { id: r.id } });
    }
    const c = client!;
    const url = `${(process.env.APP_ORIGIN ?? '').replace(/\/$/, '')}/clients/${c.id}`;

    // 3. Plan d'appels : seulement tant que rien n'est publié. Un client déjà en
    // service n'est jamais réécrit depuis Synapse (la publication supprimerait
    // tout ce qui n'est pas dans le brouillon).
    const { cfg } = await readConfig(this.wazo, c as any, []);
    const live = cfg.users.length + cfg.grp.length + cfg.files.length + cfg.svi.length + cfg.nums.length;
    if (live > 0) {
      await this.audit.log({ actorName: 'Synapse', action: 'Synapse : fiche client mise à jour, plan d’appels non repris (client déjà en service)', clientId: c.id, ip });
      return { clientId: c.id, url, created, draft: false, warnings: ['Ce client est déjà en service dans Wazo : la fiche est à jour, mais le plan d’appels n’a pas été repris. Les modifications se font dans Telora.'] };
    }
    const conv = convertPlans(b.sites, cfg, c.mainNumber);
    const hadDraft = !!(await this.db.configDraft.findUnique({ where: { clientId: c.id } }));
    await this.db.configDraft.upsert({ where: { clientId: c.id }, create: { clientId: c.id, data: conv.draft, updatedBy: 'Synapse' }, update: { data: conv.draft, updatedById: null, updatedBy: 'Synapse', notes: Prisma.DbNull } });
    const meta: Meta = { ...((c.meta as Meta) ?? {}), devices: conv.devices, sites: conv.sites, userSite: conv.userSite, synapse: { at: new Date().toISOString(), warnings: conv.warnings } };
    await this.prisma.client.update({ where: { id: c.id }, data: { meta: meta as Prisma.InputJsonValue } });
    if (hadDraft) conv.warnings.unshift('Le brouillon précédent a été remplacé par le plan d’appels de Synapse');
    const counts = { utilisateurs: conv.draft.xu.length, telephones: Object.keys(conv.devices).length, groupes: conv.draft.grp.length, files: conv.draft.files.length,
      svi: conv.draft.svi.length, messageries: conv.draft.vm.length, numeros: conv.draft.nums.length, horaires: conv.draft.hor.length };
    await this.audit.log({ actorName: 'Synapse', action: 'Synapse : plan d’appels déposé en brouillon', target: `${c.name}${b.sites.length > 1 ? ` (${b.sites.length} sites)` : ''}`, clientId: c.id, ip, after: { ...counts, alertes: conv.warnings.length } });
    return { clientId: c.id, url, created, draft: true, counts, warnings: conv.warnings };
  }
}
