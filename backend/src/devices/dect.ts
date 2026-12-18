// Borne DECT : combinés et bases radio, traduits en paramètres Yealink.
// Fonctions pures, testées à part (test/bornes-dect.test.js).
//
// Règle unique : combiné n = compte n = ligne en position n sur la borne.
// - Borne monocellule (W70B, W60B...) : chaque combiné reçoit et appelle sur son seul compte
//   (handset.n.incoming_lines / dial_out_lines), quel que soit le réglage par défaut du firmware.
// - DECT Manager (W75DM, W80DM, W90DM) : le combiné n est lié au compte n par la borne elle-même.
//   Telora pose son nom et la liste des bases radio autorisées.
// - IPUI connu (W70B, W75DM, W80DM, W90DM) : handset.n.ipui + handset.n.reg.enable, le combiné
//   s'enregistre sur son compte sans appairage. Sur un combiné déjà appairé, cela le désappaire.
// Ces lignes passent avant les paramètres bruts du poste, qui gardent le dernier mot.
import { BadRequestException } from '@nestjs/common';
import type { PhoneInfo } from './models.catalog';

export type Handset = { model: string; ipui: string };
export type Base = { mac: string; name: string; sync: number };
export type Dect = { handsets: Handset[]; bases: Base[] };

const bad = (m: string) => new BadRequestException(m);
const clean = (s: unknown, n: number) => String(s ?? '').replace(/[\r\n=]/g, ' ').trim().slice(0, n);
export const isDm = (i: PhoneInfo) => i.role === 'borne' && i.bases > 0;
export const macOf = (s: string) => s.toLowerCase().replace(/[^0-9a-f]/g, '');

export function readDect(raw: Record<string, unknown> | null | undefined): Dect {
  const d = (raw?.X_telora_dect ?? {}) as Partial<Dect>;
  return {
    handsets: Array.isArray(d.handsets) ? d.handsets.map((h: any) => ({ model: String(h?.model ?? ''), ipui: String(h?.ipui ?? '') })) : [],
    bases: Array.isArray(d.bases) ? d.bases.map((b: any) => ({ mac: String(b?.mac ?? ''), name: String(b?.name ?? ''), sync: Number(b?.sync) || 1 })) : [],
  };
}

// Vérifie et normalise ce qui arrive de l'interface.
export function checkDect(i: PhoneInfo, d: { handsets?: unknown; bases?: unknown }): Dect {
  if (i.role !== 'borne') throw bad('Ce poste n’est pas une borne DECT');
  const hs = Array.isArray(d.handsets) ? d.handsets : [];
  if (hs.length > i.lines) throw bad(`${i.name} porte ${i.lines} combinés au plus`);
  const handsets = hs.map((h: any, k) => {
    const ipui = clean(h?.ipui, 16).toUpperCase();
    if (ipui && !i.ipui) throw bad(`${i.name} : l’enregistrement par IPUI n’est pas géré, appaire le combiné ${k + 1} sur place`);
    if (ipui && !/^[0-9A-F]{10}$/.test(ipui)) throw bad(`Combiné ${k + 1} : IPUI de 10 caractères hexadécimaux attendu (ex. 0328D3C1A2)`);
    return { model: clean(h?.model, 24), ipui };
  });
  const seen = new Set<string>();
  for (const [k, h] of handsets.entries()) { if (h.ipui && seen.has(h.ipui)) throw bad(`Combiné ${k + 1} : IPUI déjà utilisé`); if (h.ipui) seen.add(h.ipui); }
  const bs = Array.isArray(d.bases) ? d.bases : [];
  if (bs.length && !isDm(i)) throw bad(`${i.name} n’est pas un DECT Manager : pas de bases radio`);
  if (bs.length > i.bases) throw bad(`${i.name} gère ${i.bases} bases au plus`);
  const macs = new Set<string>();
  const bases = bs.map((b: any, k) => {
    const mac = macOf(String(b?.mac ?? ''));
    if (mac.length !== 12) throw bad(`Base ${k + 1} : adresse MAC invalide`);
    if (macs.has(mac)) throw bad(`Base ${k + 1} : adresse MAC en double`);
    macs.add(mac);
    const sync = Number(b?.sync);
    if (!Number.isInteger(sync) || sync < 1 || sync > 10) throw bad(`Base ${k + 1} : niveau de synchro entre 1 et 10`);
    return { mac, name: clean(b?.name, 40), sync };
  });
  return { handsets, bases };
}

// Lignes Yealink de la borne. names : nom de l'utilisateur de chaque compte (1, 2...).
export function dectCfg(i: PhoneInfo, d: Dect, names: Record<number, string>): string {
  const l: string[] = [];
  d.handsets.forEach((h, k) => {
    const n = k + 1;
    const name = clean(names[n] ?? '', 24);
    if (name) l.push(`handset.${n}.name = ${name}`);
    if (!isDm(i)) l.push(`handset.${n}.incoming_lines = ${n}`, `handset.${n}.dial_out_lines = ${n}`, `handset.${n}.dial_out_default_line = ${n}`);
    if (i.ipui && h.ipui) l.push(`handset.${n}.ipui = ${h.ipui}`, `handset.${n}.reg.enable = 1`);
  });
  if (isDm(i)) d.bases.forEach((b, k) => {
    const n = k + 1;
    l.push(`station.allowed.${n}.mac = ${b.mac}`, `station.allowed.${n}.sync.level = ${b.sync}`);
    if (b.name) l.push(`station.allowed.${n}.name = ${b.name}`);
  });
  return l.join('\n');
}
