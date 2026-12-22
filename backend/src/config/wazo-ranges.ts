import { BadRequestException } from '@nestjs/common';
import type { WazoService } from '../wazo/wazo.service';
import { isEmergency, userRanges } from '../common/emergency';
import { stored } from '../settings/store';

// Wazo refuse (400) tout numéro interne qui n'est pas dans une plage du contexte
// pour son type : un groupe en 602 exige une plage de groupes qui contient 602.
// Les contextes créés par Telora n'avaient qu'une plage d'utilisateurs (100-199) :
// on élargit donc le contexte à la volée, par centaine (600-699), avant d'écrire.

export type RangeKind = 'user' | 'group' | 'queue' | 'conference_room';
const KEY: Record<RangeKind, string> = { user: 'user_ranges', group: 'group_ranges', queue: 'queue_ranges', conference_room: 'conference_room_ranges' };

type Range = { start: string; end: string };
const inside = (r: Range, n: string) => r.start.length === n.length && r.end.length === n.length && Number(r.start) <= Number(n) && Number(n) <= Number(r.end);

// Numérotation d'un nouveau client : page Admin, sinon les plages d'origine.
export type Numbering = Record<'user' | 'group' | 'queue' | 'conference', [string, string]>;
export const DEFAULT_NUMBERING: Numbering = { user: ['100', '199'], group: ['600', '699'], queue: ['700', '799'], conference: ['800', '899'] };
export const numbering = (): Numbering => stored<Numbering>('clients.numbering') ?? DEFAULT_NUMBERING;
const span = ([a, b]: [string, string]) => userRanges(Number(a), Number(b)); // sans les numéros d'urgence
export const contextRanges = (n: Numbering = numbering()) => ({ user_ranges: span(n.user), group_ranges: span(n.group), queue_ranges: span(n.queue), conference_room_ranges: span(n.conference) });

// La centaine du numéro, sans les numéros d'urgence qu'elle contient.
export function block(n: string): Range[] {
  if (n.length < 3) return [{ start: n, end: n }];
  const head = n.slice(0, -2);
  if (head.startsWith('0')) return [{ start: `${head}00`, end: `${head}99` }];
  return userRanges(Number(`${head}00`), Number(`${head}99`));
}

async function contextByName(w: WazoService, t: string, name: string) {
  const r = await w.get<{ items: any[] }>(`/confd/1.1/contexts?search=${encodeURIComponent(name)}&recurse=false`, t);
  const c = (r?.items ?? []).find((x) => x.name === name);
  if (!c) throw new BadRequestException(`Contexte ${name} introuvable dans Wazo`);
  return c;
}

export async function ensureRange(w: WazoService, t: string, context: string, kind: RangeKind, exten: string) {
  if (!/^\d+$/.test(exten)) throw new BadRequestException(`Numéro interne invalide : ${exten || '(vide)'}`);
  if (isEmergency(exten)) throw new BadRequestException(`Le ${exten} est un numéro d’urgence : à changer`);
  const c = await contextByName(w, t, context);
  const cur: Range[] = (c[KEY[kind]] ?? []).map((r: any) => ({ start: String(r.start), end: String(r.end ?? r.start) }));
  if (cur.some((r) => inside(r, exten))) return;
  // Mise à jour partielle : seule la plage concernée est envoyée.
  await w.put(`/confd/1.1/contexts/${c.id}`, { [KEY[kind]]: [...cur, ...block(exten)] }, t);
}

const owner = (e: any) => {
  if (e.group) return `le groupe ${e.group.label ?? e.group.name ?? e.group.id}`;
  if (e.queue) return `la file ${e.queue.label ?? e.queue.name ?? e.queue.id}`;
  if (e.lines?.length) return 'un utilisateur';
  if (e.conference) return `la conférence ${e.conference.name ?? e.conference.id}`;
  if (e.parking_lot) return 'un parking';
  if (e.incall) return 'un numéro entrant';
  if (e.outcall) return 'une sortie';
  return null;
};

async function findExten(w: WazoService, t: string, context: string, exten: string) {
  const r = await w.get<{ items: any[] }>(`/confd/1.1/extensions?context=${encodeURIComponent(context)}&exten=${encodeURIComponent(exten)}&recurse=false`, t);
  return (r?.items ?? []).find((x) => x.exten === exten && x.context === context) ?? null;
}

// Numéro libre (ou laissé orphelin par une publication interrompue) prêt à être
// rattaché : la plage est ouverte si besoin, un doublon donne un message clair.
// kind null : type sans plage dans Wazo (parking), seul le doublon est vérifié.
export async function claimExten(w: WazoService, t: string, context: string, kind: RangeKind | null, exten: string): Promise<{ id: number }> {
  if (kind) await ensureRange(w, t, context, kind, exten);
  else if (!/^\d+$/.test(exten) || isEmergency(exten)) throw new BadRequestException(`Numéro interne invalide : ${exten || '(vide)'}`);
  const ex = await findExten(w, t, context, exten);
  if (ex) {
    const who = owner(ex);
    if (who) throw new BadRequestException(`Le ${exten} est déjà pris par ${who}`);
    return { id: ex.id };
  }
  return w.post<{ id: number }>('/confd/1.1/extensions', { exten, context }, t);
}

// Changement de numéro d'une extension existante (même contexte).
export async function moveExten(w: WazoService, t: string, e: { id: number; context: string }, kind: RangeKind | null, exten: string) {
  if (kind) await ensureRange(w, t, e.context, kind, exten);
  else if (!/^\d+$/.test(exten) || isEmergency(exten)) throw new BadRequestException(`Numéro interne invalide : ${exten || '(vide)'}`);
  const ex = await findExten(w, t, e.context, exten);
  if (ex && ex.id !== e.id) {
    const who = owner(ex);
    if (who) throw new BadRequestException(`Le ${exten} est déjà pris par ${who}`);
    await w.del(`/confd/1.1/extensions/${ex.id}`, t);
  }
  await w.put(`/confd/1.1/extensions/${e.id}`, { exten, context: e.context }, t);
}
