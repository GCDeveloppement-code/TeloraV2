import { BadRequestException } from '@nestjs/common';
import { deviceInfo } from './models.catalog';

// Place d'une ligne sur un équipement Wazo.
// Un poste porte une ligne. Une borne DECT (W70B, W75DM, W80DM, W90DM...) en porte plusieurs :
// chaque ligne a une position (1, 2, 3...) qui devient le compte SIP n° position dans la
// configuration de la borne (greffon wazo-provd). Deux lignes à la même position sur une même
// borne : la seconde écraserait la première, d'où une position libre calculée ici avant chaque
// attribution. Une base radio ou un combiné ne reçoit jamais de ligne.

type Wazo = { get<T = any>(path: string, tenant: string): Promise<T>; put(path: string, body: unknown, tenant: string): Promise<unknown> };
type LineLike = { id: number; position?: number | null; device_id?: string | null };

// Nombre de lignes que l'équipement accepte (0 : aucune).
export function capacity(d: any): number {
  const i = deviceInfo(d);
  return i.role === 'borne' ? i.lines : i.role === 'poste' ? 1 : 0;
}

export function refuseRole(d: any): void {
  const i = deviceInfo(d);
  if (i.role === 'base') throw new BadRequestException(`${i.name} est une base radio : la ligne va sur le DECT Manager`);
  if (i.role === 'combine') throw new BadRequestException(`${i.name} est un combiné : la ligne va sur sa borne`);
}

// Première position libre (1..max) en dehors des positions déjà prises.
export function freeSlot(d: any, taken: number[]): number {
  refuseRole(d);
  const i = deviceInfo(d);
  const max = capacity(d);
  if (taken.length >= max) {
    if (i.role === 'borne') throw new BadRequestException(`Cette borne porte déjà ${max} lignes, son maximum`);
    throw new BadRequestException(i.known ? 'Ce poste a déjà une ligne' : 'Ce poste a déjà une ligne. Si c’est une borne DECT, prépare-la avec son modèle ou attends son premier contact');
  }
  const used = new Set(taken);
  for (let p = 1; p <= max; p++) if (!used.has(p)) return p;
  throw new BadRequestException('Aucune position libre sur cette borne');
}

// Position libre pour la ligne lineId sur l'équipement d (lignes du client lues si absentes).
export async function planSlot(w: Wazo, tenant: string, d: any, lineId: number, all?: LineLike[]): Promise<number> {
  const lines: LineLike[] = all ?? ((await w.get<any>('/confd/1.1/lines?recurse=false', tenant))?.items ?? []);
  const on = lines.filter((l) => l.device_id === d.id && l.id !== lineId);
  // La liste ne donne pas toujours la position : on relit la ligne dans ce cas.
  const taken = await Promise.all(on.map(async (l) => Number(l.position ?? (await w.get<any>(`/confd/1.1/lines/${l.id}`, tenant).catch(() => null))?.position) || 1));
  return freeSlot(d, taken);
}

// Pose la position (si elle change) puis associe la ligne à l'équipement.
export async function applySlot(w: Wazo, tenant: string, line: LineLike, deviceId: string, position: number): Promise<void> {
  if ((line.position ?? 1) !== position) await w.put(`/confd/1.1/lines/${line.id}`, { position }, tenant);
  await w.put(`/confd/1.1/lines/${line.id}/devices/${encodeURIComponent(deviceId)}`, undefined, tenant);
}
