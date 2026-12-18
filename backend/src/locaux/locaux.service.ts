import { BadRequestException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import { enrich, geocode, pickAt, rnbAround, rnbByBan, type RnbRow } from './geo';
import { EMPTY, MAX_LEVELS, cleanFootprint, sanitize, sniffImage } from './plan';

// BETA « Locaux » : plan des bureaux d'un site pour retrouver un poste pendant un support.
// Le bâtiment vient des données publiques (voir geo.ts), le reste est dessiné par le chef
// de projet : niveaux, plan d'évacuation calé sur le contour, pièces, emplacement des postes.
// Tout est gardé dans la base de Telora (images comprises) : rien à recopier lors d'une migration.

export interface SaveIn {
  address?: string | null; banKey?: string | null; lng?: number | null; lat?: number | null;
  rnbId?: string | null; bdtopoId?: string | null; footprint?: unknown; heightM?: number | null;
  levels: number; data: unknown; changes?: string[];
}

const MAX_IMAGE = 8 * 1024 * 1024;
const KEY = /^[\w-]{1,64}$/;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const txt = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
export const levelName = (l: number) => (l === 0 ? 'rez-de-chaussée' : l === 1 ? '1er étage' : `${l}e étage`);

type Row = Prisma.SitePlanGetPayload<{ include: { images: { select: { level: true; createdAt: true } } } }>;
const IMG = { images: { select: { level: true, createdAt: true } } } as const;

function view(r: Row) {
  return {
    siteKey: r.siteKey, address: r.address, banKey: r.banKey, lng: r.lng, lat: r.lat, rnbId: r.rnbId, bdtopoId: r.bdtopoId,
    footprint: r.footprint, heightM: r.heightM, levels: r.levels, data: r.data, updatedAt: r.updatedAt, updatedBy: r.updatedBy,
    images: r.images.map((i) => ({ level: i.level, v: i.createdAt.getTime() })).sort((a, b) => a.level - b.level),
  };
}

@Injectable()
export class LocauxService {
  constructor(private prisma: PrismaService, private clients: ClientsService, private audit: AuditService) {}

  private sitesOf(c: { meta: Prisma.JsonValue }) {
    const s = ((c.meta as any)?.sites ?? []) as { id: string; name: string }[];
    return s.length ? s.filter((x) => KEY.test(String(x.id))).map((x) => ({ key: String(x.id), name: String(x.name) })) : [{ key: 'main', name: 'Site principal' }];
  }
  private site(c: { meta: Prisma.JsonValue }, key: string) {
    const s = KEY.test(key) ? this.sitesOf(c).find((x) => x.key === key) : undefined;
    if (!s) throw new NotFoundException('Site introuvable');
    return s;
  }
  private row(clientId: string, siteKey: string) {
    return this.prisma.sitePlan.findUnique({ where: { clientId_siteKey: { clientId, siteKey } }, include: IMG });
  }

  async get(u: AuthUser, id: string) {
    const c = await this.clients.get(u, id);
    const rows = await this.prisma.sitePlan.findMany({ where: { clientId: c.id }, include: IMG });
    return { city: c.city, sites: this.sitesOf(c), plans: rows.map(view) };
  }

  async search(u: AuthUser, id: string, q: string) {
    await this.clients.get(u, id);
    const s = txt(q, 200);
    if (s.length < 3) throw new BadRequestException('Tape au moins 3 caractères');
    return { adresses: await geocode(s) };
  }

  // Bâtiments trouvés pour une adresse (clé BAN) ou sous un clic sur la carte.
  async buildings(u: AuthUser, id: string, b: { banKey?: string; lng?: number; lat?: number }) {
    await this.clients.get(u, id);
    let rows: RnbRow[] = [];
    if (b.banKey) rows = await rnbByBan(b.banKey);
    if (!rows.length && fin(b.lng) && fin(b.lat)) rows = pickAt(await rnbAround({ lng: b.lng, lat: b.lat }), { lng: b.lng, lat: b.lat });
    return { batiments: await enrich(rows) };
  }

  async save(u: AuthUser, id: string, key: string, b: SaveIn, ip: string) {
    const c = await this.clients.get(u, id);
    const s = this.site(c, key);
    const levels = Math.max(1, Math.min(MAX_LEVELS, Math.round(b.levels)));
    const data = sanitize(b.data, levels);
    const footprint = cleanFootprint(b.footprint);
    const pt = fin(b.lng) && fin(b.lat) && Math.abs(b.lng) <= 180 && Math.abs(b.lat) <= 90;
    const fields = {
      address: txt(b.address, 200) || null, banKey: b.banKey || null, lng: pt ? b.lng! : null, lat: pt ? b.lat! : null,
      rnbId: b.rnbId || null, bdtopoId: b.bdtopoId || null, footprint: footprint ? (footprint as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      heightM: fin(b.heightM) && b.heightM > 0 ? Math.min(400, b.heightM) : null, levels,
      data: data as unknown as Prisma.InputJsonValue, updatedBy: u.name,
    };
    const r = await this.prisma.sitePlan.upsert({
      where: { clientId_siteKey: { clientId: c.id, siteKey: s.key } },
      create: { clientId: c.id, siteKey: s.key, ...fields }, update: fields, select: { id: true },
    });
    // Niveaux retirés : leurs plans d'évacuation partent avec.
    await this.prisma.planImage.deleteMany({ where: { sitePlanId: r.id, level: { gte: levels } } });
    const changes = (b.changes ?? []).map((x) => txt(x, 120)).filter(Boolean).slice(0, 30);
    if (changes.length) await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Locaux (BETA) : plan modifié', target: s.name, clientId: c.id, after: { changes }, ip });
    return view((await this.row(c.id, s.key))!);
  }

  async remove(u: AuthUser, id: string, key: string, ip: string) {
    const c = await this.clients.get(u, id);
    const s = this.site(c, key);
    const r = await this.prisma.sitePlan.deleteMany({ where: { clientId: c.id, siteKey: s.key } });
    if (r.count) await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Locaux (BETA) : plan effacé', target: s.name, clientId: c.id, ip });
    return { ok: true };
  }

  async putImage(u: AuthUser, id: string, key: string, level: number, body: unknown, ip: string) {
    const c = await this.clients.get(u, id);
    const s = this.site(c, key);
    if (!Buffer.isBuffer(body) || !body.length) throw new BadRequestException('Fichier vide');
    if (body.length > MAX_IMAGE) throw new PayloadTooLargeException('Image trop lourde (8 Mo au plus)');
    const mime = sniffImage(body);
    if (!mime) throw new BadRequestException('Image JPEG, PNG ou WebP attendue');
    const bytes = new Uint8Array(body);
    let r = await this.row(c.id, s.key);
    if (!r) {
      if (level !== 0) throw new BadRequestException('Choisis d’abord le bâtiment et ses niveaux');
      r = await this.prisma.sitePlan.create({ data: { clientId: c.id, siteKey: s.key, levels: 1, data: EMPTY as unknown as Prisma.InputJsonValue, updatedBy: u.name }, include: IMG });
    }
    if (level < 0 || level >= r.levels) throw new BadRequestException('Ce niveau n’existe pas dans le bâtiment');
    const img = await this.prisma.planImage.upsert({
      where: { sitePlanId_level: { sitePlanId: r.id, level } },
      create: { sitePlanId: r.id, level, mime, bytes, createdBy: u.name },
      update: { mime, bytes, createdBy: u.name, createdAt: new Date() },
      select: { createdAt: true },
    });
    await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Locaux (BETA) : plan d’évacuation importé', target: `${s.name}, ${levelName(level)}`, clientId: c.id, ip });
    return { level, v: img.createdAt.getTime() };
  }

  async getImage(u: AuthUser, id: string, key: string, level: number) {
    const c = await this.clients.get(u, id);
    const s = this.site(c, key);
    const img = await this.prisma.planImage.findFirst({ where: { level, sitePlan: { clientId: c.id, siteKey: s.key } }, select: { mime: true, bytes: true } });
    if (!img) throw new NotFoundException('Aucun plan pour ce niveau');
    return img;
  }

  async delImage(u: AuthUser, id: string, key: string, level: number, ip: string) {
    const c = await this.clients.get(u, id);
    const s = this.site(c, key);
    const r = await this.prisma.planImage.deleteMany({ where: { level, sitePlan: { clientId: c.id, siteKey: s.key } } });
    if (r.count) await this.audit.log({ actorId: u.id, actorName: u.name, action: 'Locaux (BETA) : plan d’évacuation retiré', target: `${s.name}, ${levelName(level)}`, clientId: c.id, ip });
    return { ok: true };
  }
}
