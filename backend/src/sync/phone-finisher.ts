import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { WazoService } from '../wazo/wazo.service';
import { cfgId, DevicesService, editableDevice } from '../devices/devices.service';
import { deviceInfo } from '../devices/models.catalog';
import { FunckeysService } from '../ops/funckeys.service';
import { RpsService } from '../rps/rps.service';
import { stable } from '../config/periods';
import type { Device, Keys } from './synapse-plan';

export interface Todo { devs: Record<string, Device>; keys: Record<string, Keys>; radio: Record<string, string[]>; ready: boolean; tries: number; errors: string[]; next?: number }
type Left = Pick<Todo, 'devs' | 'keys' | 'radio'>;

// Ce que la publication ne fait pas elle-même pour les téléphones venus de Synapse :
// numéro de série, mot de passe propre au poste, combinés DECT, remplacement, touches, RPS.
// Rejouable : chaque étape regarde d'abord ce qui est déjà fait.
@Injectable()
export class PhoneFinisher {
  constructor(private wazo: WazoService, private devices: DevicesService, private funckeys: FunckeysService, private rps: RpsService) {}

  async run(user: AuthUser, c: { id: string; wazoTenantUuid: string }, todo: Todo, known: Record<string, { want: string; print: string | null }>) {
    const t = c.wazoTenantUuid, W = this.wazo;
    const left: Left = { devs: {}, keys: {}, radio: {} }, errors: string[] = [], keys: Record<string, { want: string; print: string | null }> = {};
    const lost = (who: string, e: unknown) => errors.push(`${who} : ${(e as Error).message}`);
    // 404 : la personne a été retirée dans Telora, il n'y a plus rien à finir pour elle.
    const person = (k: string) => W.get<any>(`/confd/1.1/users/${k}`, t).catch((e: Error) => { if (/404|introuvable/i.test(e.message)) return null; throw e; });
    const bornes = new Map<string, { mac: string; slots: Map<number, { lineId: number; d: Device; k: string }> }>();
    for (const [k, dv] of Object.entries(todo.devs)) {
      let who = 'Téléphone';
      try {
        const u = await person(k); if (!u) continue;
        who = `${u.firstname ?? ''} ${u.lastname ?? ''}`.trim();
        const lineId = Number(u.lines?.[0]?.id); if (!lineId) throw new Error('pas de ligne');
        const line = await W.get<any>(`/confd/1.1/lines/${lineId}`, t);
        if (!line.device_id) { errors.push(`${who} : téléphone ${dv.mac} à attribuer dans « Postes »`); continue; }
        let d = await W.get<any>(`/confd/1.1/devices/${line.device_id}`, t);
        if (String(d.mac ?? '').toLowerCase() !== dv.mac) {
          if (dv.pos || deviceInfo(d).role === 'borne') throw new Error(`nouvelle borne ${dv.mac} à poser à la main dans « Postes »`);
          const r = await this.devices.replace(user, c.id, d.id, { mac: dv.mac }, '');
          d = await W.get<any>(`/confd/1.1/devices/${r.id}`, t);
        }
        if (dv.sn && dv.sn !== d.sn) {
          await W.put(`/confd/1.1/devices/${d.id}`, { ...editableDevice(d), ...(d.template_id ? { template_id: d.template_id } : {}), sn: dv.sn }, t);
          d = { ...d, sn: dv.sn };
        }
        if (dv.pos) {
          const b = bornes.get(d.id) ?? { mac: dv.mac, slots: new Map() };
          b.slots.set(dv.pos, { lineId, d: dv, k }); bornes.set(d.id, b);
          continue; // la borne est finie plus bas, avec tous ses combinés
        }
        if (d.template_id !== cfgId(d.id)) await this.devices.secure(user, c.id, d.id, '', true, true);
        await this.rps.syncDevice(c.id, d.id, { name: user.name });
      } catch (e) { left.devs[k] = dv; lost(who, e); }
    }
    // Bases radio changées sans changement de combiné : la borne est relue par sa MAC.
    for (const mac of Object.keys(todo.radio)) if (![...bornes.values()].some((b) => b.mac === mac)) {
      const d = ((await W.get<any>('/confd/1.1/devices', t).catch(() => null))?.items ?? []).find((x: any) => String(x.mac ?? '').toLowerCase() === mac);
      if (d) bornes.set(d.id, { mac, slots: new Map() }); else left.radio[mac] = todo.radio[mac];
    }
    for (const [id, b] of bornes) {
      try {
        // Les combinés posés dans Telora gardent leur place.
        const cur = await this.devices.borne(user, c.id, id);
        const n = Math.max(cur.handsets.length, 0, ...b.slots.keys());
        const mine = new Set([...b.slots.values()].map((s) => s.lineId));
        const handsets = Array.from({ length: n }, (_, i) => {
          const s = b.slots.get(i + 1), h = cur.handsets[i];
          if (s) return { lineId: s.lineId, model: s.d.handset || h?.model || '', ipui: cur.ipui ? s.d.ipui || h?.ipui || '' : '' };
          return { lineId: h?.lineId && !mine.has(h.lineId) ? h.lineId : null, model: h?.model ?? '', ipui: h?.ipui ?? '' };
        });
        const have = new Set(cur.radio.map((r) => r.mac));
        const bases = cur.dm ? [...cur.radio, ...(todo.radio[b.mac] ?? []).map((m) => m.replace(/[^0-9a-f]/gi, '').toLowerCase()).filter((m) => !have.has(m)).map((mac, i) => ({ mac, name: `Base ${cur.radio.length + i + 1}`, sync: cur.radio.length + i ? 2 : 1 }))] : [];
        if (!same3(cur, handsets, bases)) await this.devices.saveBorne(user, c.id, id, { handsets, bases }, '', true);
        await this.rps.syncDevice(c.id, id, { name: user.name });
      } catch (e) { for (const s of b.slots.values()) left.devs[s.k] = s.d; if (todo.radio[b.mac]) left.radio[b.mac] = todo.radio[b.mac]; lost(`Borne ${b.mac}`, e); }
    }
    for (const [k, want] of Object.entries(todo.keys)) {
      let who = 'Touches';
      try {
        const u = await person(k); if (!u) continue;
        who = `Touches de ${`${u.firstname ?? ''} ${u.lastname ?? ''}`.trim()}`;
        const print = await this.funckeys.apply(user, c.id, k, want, known[k]?.print ?? null, '');
        if (print === null) errors.push(`${who} : modifiées dans Telora, gardées telles quelles`);
        keys[k] = { want: stable([want.blf, want.speed]), print: print ?? known[k]?.print ?? null };
      } catch (e) { left.keys[k] = want; lost(who, e); }
    }
    const some = Object.keys(left.devs).length + Object.keys(left.keys).length + Object.keys(left.radio).length > 0;
    return { left: some ? left : null, errors, keys };
  }
}
const same3 = (cur: any, handsets: unknown[], bases: unknown[]) => stable([cur.handsets.map((h: any) => ({ lineId: h.lineId ?? null, model: h.model, ipui: h.ipui })), cur.radio]) === stable([handsets, bases]);
