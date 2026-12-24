import { Injectable, Logger } from '@nestjs/common';
import { WazoService } from '../wazo/wazo.service';
import { ClientsService, type Poste } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import type { Dest } from '../config/config.types';
import { ForwardsService, type Dest as FwdDest, type FwdKind } from './forwards.service';
import { readParams } from './trunk.rules';

// « Pourquoi ça ne sonne pas ? » : ce que Wazo sait en direct (postes, présence,
// renvois, trunk). Lecture seule ; l'écran croise ces faits avec la
// configuration publiée (frontend/lib/appel.ts).
export type DiagSt = Poste['st'] | 'inconnu';
export interface DiagFwd { l: string; dest: Dest | null; warn: string | null }
export interface DiagUser { uuid: string; ext: string; st: DiagSt; detail: string; dnd: boolean; unc: DiagFwd | null; rna: DiagFwd | null; fail: Dest | null }
export interface DiagTrunk { s: 'ok' | 'warn' | 'bad' | 'unknown'; l: string; d: string }

const tname = (t: any) => t?.endpoint_sip?.label || t?.endpoint_sip?.name || `Trunk ${t?.id}`;
const RANK: DiagSt[] = ['ok', 'inconnu', 'off', 'fail', 'none'];

// Repli « injoignable » d'une personne (Telora ne le règle pas, Wazo peut en porter un).
export function failDest(d: any, uuidOf: Map<number, string>): Dest | null {
  switch (d?.type) {
    case undefined: case 'none': return null;
    case 'user': { const id = uuidOf.get(Number(d.user_id)); return id ? { t: 'user', id } : { t: 'raw', label: 'Utilisateur inconnu' }; }
    case 'group': return { t: 'grp', id: `g${d.group_id}` };
    case 'queue': return { t: 'files', id: `q${d.queue_id}` };
    case 'ivr': return { t: 'svi', id: `i${d.ivr_id}` };
    case 'voicemail': return { t: 'vm', id: `v${d.voicemail_id}` };
    case 'hangup': return { t: 'hang' };
    case 'extension': case 'outcall': return { t: 'ext', num: String(d.exten ?? '') };
    default: return { t: 'raw', label: `Destination Wazo « ${d.type} »` };
  }
}

@Injectable()
export class DiagService {
  private log = new Logger('Diagnostic');
  constructor(private wazo: WazoService, private clients: ClientsService, private forwards: ForwardsService) {}
  private items = async (path: string, t: string) => ((await this.wazo.get<{ items: any[] }>(path, t))?.items ?? []);

  async live(user: AuthUser, id: string) {
    const c = (await this.clients.get(user, id)) as any, t: string = c.wazoTenantUuid;
    const [board, postes, lines, states, users, trunk] = await Promise.all([
      this.forwards.board(user, id), this.clients.postes(user, id), this.items('/confd/1.1/lines?recurse=false', t),
      this.wazo.endpointStates(), this.items('/confd/1.1/users?recurse=false', t), this.trunk(c, t, user.kind === 'GC'),
    ]);
    const uuidOf = new Map<number, string>(users.map((u) => [Number(u.id), String(u.uuid)]));
    const sip = new Map<number, string>(lines.map((l) => [Number(l.id), String(l.endpoint_sip?.name ?? '')]));
    // Un softphone n'a pas de poste associé mais son compte SIP est enregistré : il sonne.
    // Sans réponse d'Asterisk, on ne sait pas : dire « hors ligne » serait faux.
    const stOf = (p: Poste): { st: DiagSt; detail: string } => {
      const s = states.get(sip.get(p.lineId) ?? '');
      if (s && s !== 'Unavailable') return { st: 'ok', detail: p.st === 'ok' ? p.detail : 'Enregistré' };
      if (!states.size && p.st === 'off') return { st: 'inconnu', detail: 'État du poste indisponible' };
      return { st: p.st, detail: p.detail };
    };
    const fwd = (f: { enabled: boolean; dest: FwdDest | null; warn: string | null; raw: string } | undefined): DiagFwd | null => {
      if (!f?.enabled) return null;
      const d = f.dest;
      return { l: d?.type === 'vm' ? 'une messagerie' : d?.label ?? f.raw, warn: f.warn,
        dest: d?.type === 'user' ? { t: 'user', id: d.uuid } : d?.type === 'group' ? { t: 'grp', id: `g${d.id}` } : d?.type === 'ext' ? { t: 'ext', num: d.number ?? f.raw } : null };
    };
    const people = await Promise.all(board.people.map(async (p): Promise<DiagUser> => {
      const own = postes.filter((x) => x.userUuid === p.uuid).map(stOf).sort((a, b) => RANK.indexOf(a.st) - RANK.indexOf(b.st))[0] ?? { st: 'none' as const, detail: 'Aucun poste associé' };
      const fb = await this.wazo.get<any>(`/confd/1.1/users/${p.uuid}/fallbacks`, t).catch(() => null);
      const F = p.fwd as Record<FwdKind, any>;
      return { uuid: p.uuid, ext: p.ext, ...own, dnd: p.dnd, unc: fwd(F.unconditional), rna: fwd(F.noanswer), fail: failDest(fb?.fail_destination, uuidOf) };
    }));
    return { users: people, trunk, out: { ok: board.out.ok, msg: board.out.msg } };
  }

  // Le raccordement est réservé aux équipes GC : un partenaire voit l'état, pas le nom du trunk.
  private async trunk(c: any, t: string, gc: boolean): Promise<DiagTrunk> {
    const say = (s: DiagTrunk['s'], l: string, d = ''): DiagTrunk => ({ s, l, d: gc ? d : '' });
    try {
      const [trunks, live] = await Promise.all([this.items('/confd/1.1/trunks', t), this.items('/calld/1.0/trunks?recurse=false', t)]);
      const mine = trunks.filter((x) => x.endpoint_sip?.uuid);
      if (!mine.length) return say('unknown', 'Aucun trunk SIP chez ce client');
      const st = new Map(live.map((x) => [Number(x.id), !!x.registered]));
      const rows = await Promise.all(mine.map(async (x) => {
        const ep = await this.wazo.get<any>(`/confd/1.1/endpoints/sip/${x.endpoint_sip.uuid}`, t).catch(() => null);
        const reg = ep ? readParams(ep, x, c.meta?.racc?.trunks?.[x.id]).register : null;
        return { name: tname(x), up: reg === false || reg === null ? null : st.get(Number(x.id)) ?? null };
      }));
      const down = rows.filter((r) => r.up === false), names = down.map((r) => `« ${r.name} »`).join(', ');
      if (down.length === rows.length) return say('bad', gc ? `Trunk coupé : ${names} pas enregistré chez l’opérateur` : 'Liaison opérateur coupée', 'Aucun appel extérieur n’arrive');
      if (down.length) return say('warn', gc ? `Trunk ${names} pas enregistré` : 'Une des liaisons opérateur est coupée', 'Les numéros portés par ce trunk ne reçoivent plus');
      if (rows.some((r) => r.up)) return say('ok', gc ? 'Trunk enregistré chez l’opérateur' : 'Liaison opérateur en service');
      return say('unknown', gc ? 'Trunk sans enregistrement ou sans statut : état non vérifiable' : 'État de la liaison opérateur non vérifiable');
    } catch (e) { this.log.warn(`Trunks : ${(e as Error).message}`); return say('unknown', gc ? 'Statut du trunk indisponible' : 'État de la liaison opérateur non vérifiable'); }
  }
}
