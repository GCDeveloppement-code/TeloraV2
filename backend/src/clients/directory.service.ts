import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { prepareTenant } from '../devices/tenant-net';
import { prepareOutgoing } from '../ops/raccordement.wazo';
import { contextRanges, numbering } from '../config/wazo-ranges';
import { stored } from '../settings/store';

// Annuaire : partenaires et clients. Seul endroit qui les crée ou les modifie,
// que la demande vienne de l'interface ou, plus tard, de Synapse. Avec un
// synapseId, la création est rejouable : si la fiche existe déjà, on la renvoie
// au lieu d'en créer une deuxième.
export interface PartnerInput { name: string; color: string; synapseId?: string | null }
export interface ClientInput { name: string; city: string; partnerId: string; mainNumber?: string | null; internalNote?: string | null; synapseId?: string | null }
// Qui agit : un compte connecté, ou plus tard Synapse ({ id: null, name: 'Synapse', kind: 'GC' }).
export type Actor = { id: string | null; name: string; kind: AuthUser['kind'] };

// Numéro français à 10 chiffres, rangé par paires : « 02 41 63 55 70 ».
export function normNumber(v?: string | null): string | null {
  const s = (v ?? '').replace(/[\s.\-()]/g, '');
  if (!s) return null;
  const n = s.startsWith('+33') ? '0' + s.slice(3) : s.startsWith('0033') ? '0' + s.slice(4) : s;
  if (!/^0[1-9]\d{8}$/.test(n)) throw new BadRequestException('Numéro principal : 10 chiffres attendus, par exemple 02 41 63 55 70');
  return n.replace(/(\d{2})(?=\d)/g, '$1 ');
}

export function slugify(name: string) {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'partenaire';
}

const clean = (v?: string | null) => (v ?? '').trim() || null;
const isConflict = (e: unknown) => (e as { code?: string })?.code === 'P2002';

@Injectable()
export class DirectoryService {
  private log = new Logger('Annuaire');
  constructor(private prisma: PrismaService, private wazo: WazoService, private audit: AuditService) {}

  private gc(u: Actor) { if (u.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC'); }

  // ---------- Partenaires ----------
  async createPartner(u: Actor, b: PartnerInput, ip = '') {
    this.gc(u);
    const name = b.name.trim(), synapseId = clean(b.synapseId);
    if (synapseId) {
      const ex = await this.prisma.partner.findUnique({ where: { synapseId } });
      if (ex) return { id: ex.id, existing: true };
    }
    if (await this.prisma.partner.findUnique({ where: { name } })) throw new ConflictException('Ce partenaire existe déjà');
    const base = slugify(name);
    let slug = base;
    for (let i = 2; await this.prisma.partner.findUnique({ where: { slug } }); i++) slug = `${base.slice(0, 36)}-${i}`;
    const p = await this.prisma.partner.create({ data: { name, slug, color: b.color, synapseId } });
    await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Partenaire créé', target: name, ip, after: { couleur: b.color, synapse: synapseId } });
    return { id: p.id, existing: false };
  }

  async updatePartner(u: Actor, id: string, b: Partial<PartnerInput>, ip = '') {
    this.gc(u);
    const p = await this.prisma.partner.findUnique({ where: { id } });
    if (!p) throw new NotFoundException();
    const data: Record<string, string | null> = {};
    if (b.name !== undefined) data.name = b.name.trim();
    if (b.color !== undefined) data.color = b.color;
    if (b.synapseId !== undefined) data.synapseId = clean(b.synapseId);
    try { await this.prisma.partner.update({ where: { id }, data }); }
    catch (e) { if (isConflict(e)) throw new ConflictException('Ce nom ou cet identifiant Synapse est déjà utilisé'); throw e; }
    await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Partenaire modifié', target: p.name, ip,
      before: { nom: p.name, couleur: p.color, synapse: p.synapseId }, after: data });
    return { ok: true };
  }

  // ---------- Clients ----------
  // Un client = un tenant Wazo avec son contexte interne (numéros 100 à 199) et
  // son contexte entrant. Si une étape échoue, le tenant créé est supprimé :
  // jamais de tenant orphelin sans fiche Telora.
  async createClient(u: Actor, b: ClientInput, ip = '') {
    this.gc(u);
    const synapseId = clean(b.synapseId);
    if (synapseId) {
      const ex = await this.prisma.client.findUnique({ where: { synapseId } });
      if (ex) return { id: ex.id, existing: true };
    }
    const partner = await this.prisma.partner.findUnique({ where: { id: b.partnerId } });
    if (!partner) throw new BadRequestException('Partenaire introuvable');
    const name = b.name.trim(), city = b.city.trim(), mainNumber = normNumber(b.mainNumber);
    if (await this.prisma.client.findFirst({ where: { name, city, partnerId: partner.id } }))
      throw new ConflictException(`${name} (${city}) existe déjà chez ${partner.name}`);

    let tenant: string | null = null;
    try {
      tenant = await this.createTenant(name);
      const internal = await this.wazo.post<{ name: string }>('/confd/1.1/contexts', { label: 'Interne', type: 'internal', ...contextRanges() }, tenant);
      await this.wazo.post('/confd/1.1/contexts', { label: 'Entrant', type: 'incall' }, tenant);
      // Contexte sortant relié à l'interne et sortie France prête : sans eux, aucun
      // numéro externe (ni renvoi vers un portable) ne peut sortir. Reste le trunk.
      await prepareOutgoing(this.wazo, tenant, internal.name, mainNumber);
      const c = await this.prisma.client.create({ data: {
        name, city, partnerId: partner.id, wazoTenantUuid: tenant, wazoContext: internal.name, mainNumber, internalNote: clean(b.internalNote), synapseId,
        // Numérotation choisie dans Admin : gardée avec le client, pour proposer les bons numéros même si elle change ensuite.
        ...(stored('clients.numbering') ? { meta: { numbering: numbering() } } : {}),
      } });
      await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Client créé', target: `${name} (${partner.name})`, clientId: c.id, ip,
        after: { ville: city, numero: mainNumber, synapse: synapseId, tenant } });
      return { id: c.id, existing: false };
    } catch (e) {
      if (tenant) {
        const t = tenant;
        await this.wazo.del(`/auth/0.1/tenants/${t}`).catch((x: Error) => this.log.error(`Tenant ${t} à supprimer à la main : ${x.message}`));
      }
      await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Création de client', target: `${name} (${partner.name})`, ip, ok: false, after: { erreur: (e as Error).message } });
      if (isConflict(e)) throw new ConflictException('Cet identifiant Synapse est déjà utilisé');
      throw e;
    }
  }

  async updateClient(u: Actor, id: string, b: Partial<ClientInput>, ip = '') {
    this.gc(u);
    const c = await this.prisma.client.findUnique({ where: { id }, include: { partner: true } });
    if (!c) throw new NotFoundException();
    const data: Record<string, string | null> = {};
    if (b.name !== undefined) data.name = b.name.trim();
    if (b.city !== undefined) data.city = b.city.trim();
    if (b.mainNumber !== undefined) data.mainNumber = normNumber(b.mainNumber);
    if (b.internalNote !== undefined) data.internalNote = clean(b.internalNote);
    if (b.synapseId !== undefined) data.synapseId = clean(b.synapseId);
    if (b.partnerId !== undefined && b.partnerId !== c.partnerId) {
      if (!(await this.prisma.partner.findUnique({ where: { id: b.partnerId } }))) throw new BadRequestException('Partenaire introuvable');
      data.partnerId = b.partnerId;
    }
    const before = Object.fromEntries(Object.keys(data).map((k) => [k, (c as Record<string, unknown>)[k] ?? null]));
    try { await this.prisma.client.update({ where: { id }, data }); }
    catch (e) { if (isConflict(e)) throw new ConflictException('Cet identifiant Synapse est déjà utilisé'); throw e; }
    await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Fiche client modifiée', target: c.name, clientId: id, ip, before, after: data });
    return { ok: true };
  }

  // Le slug Wazo fait 10 caractères au plus : « t » suivi de 9 caractères aléatoires.
  // Si le nom est déjà pris dans Wazo, on le complète avec ce slug.
  private async createTenant(name: string): Promise<string> {
    for (let i = 0; i < 3; i++) {
      const slug = 't' + randomBytes(8).toString('hex').slice(0, 9);
      try {
        const t = await this.wazo.post<{ uuid: string }>('/auth/0.1/tenants', { name: i ? `${name} (${slug})` : name, slug });
        // Clé de provisioning et réglages NAT du client ; repris au premier usage si Wazo tarde.
        await prepareTenant(this.wazo, t.uuid).catch((e) => this.log.warn(`Réglages réseau du client à reprendre : ${(e as Error).message}`));
        return t.uuid;
      } catch (e) {
        if (!(e instanceof BadGatewayException && /\(409 /.test(e.message))) throw e;
      }
    }
    throw new ConflictException('Wazo refuse de créer ce client (nom ou identifiant déjà pris)');
  }
}
