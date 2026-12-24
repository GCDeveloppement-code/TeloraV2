import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';

// Essais réels : faire sonner un poste, ou lancer un vrai appel sur un numéro
// entrant sans téléphone au départ. Détail et limites : docs/tester-un-appel.md.
//
// L'appelant est une « application » Wazo (une par client, créée au premier
// essai) : wazo-calld ouvre l'appel et Telora le suit puis le raccroche.
export const APP_NAME = 'Telora - essais';
const RING_MAX = 45, ROUTE_MAX = 120; // secondes, sonnerie comprise
const AFTER_ANSWER = 4; // un poste a décroché : l'essai de route a répondu à la question

export interface Leg { lineId: number; ext: string; who: string }
export interface TestView {
  id: string; kind: 'poste' | 'route'; ref: string; label: string; by: string; running: boolean; elapsed: number; max: number;
  ringing: Leg[]; rang: Leg[]; answered: Leg | null; auto: boolean; stopped: boolean;
}
interface Run {
  id: string; kind: TestView['kind']; ref: string; label: string; by: string; t: string; app: string; conv: string; at: number; end: number | null; max: number;
  legs: Map<number, Leg>; ringing: number[]; rang: Set<number>; answered: number | null; answeredAt: number | null; auto: boolean; stopped: boolean; timer?: NodeJS.Timeout;
}
const full = (u: any) => `${u?.firstname ?? ''} ${u?.lastname ?? ''}`.trim();
const enc = encodeURIComponent;

@Injectable()
export class CallTestService implements OnModuleDestroy {
  private log = new Logger('Essais d’appel');
  private runs = new Map<string, Run>(); // un essai à la fois par client
  private starting = new Set<string>();
  wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  now = () => Date.now();
  constructor(private wazo: WazoService, private audit: AuditService, private clients: ClientsService) {}
  onModuleDestroy() { for (const r of this.runs.values()) clearTimeout(r.timer); }

  private items = async (path: string, t: string): Promise<any[]> => (await this.wazo.get<{ items: any[] }>(path, t))?.items ?? [];
  private async client(user: AuthUser, id: string) {
    if (user.kind === 'CLIENT') throw new ForbiddenException('Réservé aux techniciens');
    const c = (await this.clients.get(user, id)) as any;
    return { id: c.id as string, t: c.wazoTenantUuid as string };
  }

  // L'application du client, prête côté wazo-calld (il l'apprend de confd avec un léger retard).
  private async app(t: string): Promise<string> {
    let app = (await this.items('/confd/1.1/applications?recurse=false', t)).find((a) => a.name === APP_NAME);
    if (!app) {
      const moh = (await this.items('/confd/1.1/moh', t).catch(() => []))[0]?.name ?? 'default';
      app = await this.wazo.post<any>('/confd/1.1/applications', { name: APP_NAME, destination: 'node', destination_options: { type: 'holding', music_on_hold: moh, answer: true } }, t);
    }
    for (let i = 0; i < 12; i++) {
      if (await this.wazo.get(`/calld/1.0/applications/${app.uuid}`, t).then(() => true, () => false)) return String(app.uuid);
      await this.wait(500);
    }
    throw new ServiceUnavailableException('Wazo n’a pas encore préparé les essais de ce client : réessaie dans une minute');
  }

  private async start(user: AuthUser, c: { id: string; t: string }, ip: string, kind: Run['kind'], ref: string, action: string, target: string, max: number, legs: Leg[], dial: (app: string) => Promise<any>) {
    const cur = this.runs.get(c.id);
    if (this.starting.has(c.id) || (cur && !cur.end)) throw new ConflictException(`Un essai est déjà en cours chez ce client${cur && !cur.end ? ` (${cur.label}, lancé par ${cur.by})` : ''}`);
    this.starting.add(c.id);
    const trace = (ok: boolean, after?: unknown) => this.audit.log({ actorId: user.id, actorName: user.name, action, target, clientId: c.id, ip, ok, after });
    try {
      const app = await this.app(c.t);
      const call = await dial(app);
      const id = String(call?.call_id ?? call?.id ?? '');
      if (!id) throw new ServiceUnavailableException('Wazo n’a pas lancé l’appel');
      const run: Run = { id, kind, ref, label: target, by: user.name, t: c.t, app, conv: String(call.conversation_id ?? id), at: this.now(), end: null, max,
        legs: new Map(legs.map((l) => [l.lineId, l])), ringing: [], rang: new Set(), answered: null, answeredAt: null, auto: false, stopped: false };
      // Filet de sécurité : même écran fermé, l'appel ne dure jamais plus que prévu.
      run.timer = setTimeout(() => { void this.hangup(run); }, max * 1000); run.timer.unref?.();
      this.runs.set(c.id, run);
      await trace(true);
      return this.view(run);
    } catch (e) { await trace(false, { erreur: (e as Error).message }); throw e; }
    finally { this.starting.delete(c.id); }
  }

  // ===== Faire sonner un poste : cette ligne seule, sans renvoi ni Ne pas déranger de Wazo =====
  async ring(user: AuthUser, id: string, lineId: number, ip: string) {
    const c = await this.client(user, id);
    const [lines, states] = await Promise.all([this.items('/confd/1.1/lines?recurse=false', c.t), this.wazo.endpointStates()]);
    const l = lines.find((x) => Number(x.id) === lineId);
    if (!l) throw new NotFoundException('Poste introuvable');
    const u = l.users?.[0], ext = String(l.extensions?.[0]?.exten ?? '');
    if (!u?.uuid) throw new BadRequestException('Cette ligne n’a pas d’utilisateur : Wazo ne sait pas la faire sonner');
    const st = states.get(l.endpoint_sip?.name ?? '');
    if (states.size && (!st || st === 'Unavailable')) throw new ConflictException('Ce poste n’est pas enregistré : il ne peut pas sonner');
    const leg = { lineId, ext, who: full(u) || 'Sans nom' };
    return this.start(user, c, ip, 'poste', String(lineId), 'Poste mis en sonnerie (essai)', `${ext} ${leg.who}`.trim(), RING_MAX, [leg], (app) => this.wazo.post('/calld/1.0/calls', {
      source: { user: u.uuid, line_id: lineId },
      destination: { context: 'wazo-application', extension: 's', priority: 1 }, // au décroché : musique d'attente
      variables: { WAZO_APPLICATION_UUID: app, 'CONNECTEDLINE(name)': 'Test Telora', 'CONNECTEDLINE(num)': ext || '0', 'CALLERID(name)': 'Test Telora', 'TIMEOUT(absolute)': String(RING_MAX) },
    }, c.t));
  }

  // ===== Tester la route : un vrai appel entrant sur le numéro, tel que Wazo le reçoit de l'opérateur =====
  async route(user: AuthUser, id: string, num: string, ip: string) {
    const c = await this.client(user, id);
    const [incalls, lines] = await Promise.all([this.items('/confd/1.1/incalls?recurse=false', c.t), this.items('/confd/1.1/lines?recurse=false', c.t)]);
    const x = incalls.find((i) => `n${i.id}` === num)?.extensions?.[0];
    if (!x?.exten || !x?.context) throw new NotFoundException('Numéro introuvable dans Wazo : publie d’abord le brouillon');
    const legs = lines.map((l) => ({ lineId: Number(l.id), ext: String(l.extensions?.[0]?.exten ?? ''), who: full(l.users?.[0]) || 'Ligne libre' }));
    return this.start(user, c, ip, 'route', num, 'Route d’appel testée (appel réel)', String(x.exten), ROUTE_MAX, legs, (app) => this.wazo.post(`/calld/1.0/applications/${app}/calls`, {
      exten: String(x.exten), context: String(x.context), autoanswer: false,
      // Le numéro du client sert d'appelant : un renvoi vers l'extérieur part ainsi avec un numéro que l'opérateur accepte.
      displayed_caller_id_name: 'Test Telora', displayed_caller_id_number: String(x.exten),
      variables: { WAZO_TENANT_UUID: c.t, 'TIMEOUT(absolute)': String(ROUTE_MAX) },
    }, c.t));
  }

  // ===== Suivi =====
  private calls = (r: Run) => this.items('/calld/1.0/calls?recurse=false', r.t);
  private mine = (r: Run, list: any[]) => list.filter((k) => k.call_id === r.id || k.conversation_id === r.conv);

  async read(user: AuthUser, id: string): Promise<TestView | null> {
    const c = await this.client(user, id), r = this.runs.get(c.id);
    if (!r) return null;
    if (!r.end) await this.refresh(r);
    return this.view(r);
  }

  private async refresh(r: Run) {
    let all: any[];
    try { all = this.mine(r, await this.calls(r)); } catch (e) { this.log.warn(`Suivi : ${(e as Error).message}`); return; }
    if (r.end) return;
    const me = all.find((k) => k.call_id === r.id);
    r.ringing = [];
    for (const k of all) {
      // Pour un essai de poste, l'appel suivi est la ligne elle-même.
      const line = r.kind === 'poste' ? (k === me ? [...r.legs.keys()][0] : null) : k === me ? null : k.line_id ?? null;
      if (line === null) continue;
      if (k.status === 'Ringing') { r.ringing.push(Number(line)); r.rang.add(Number(line)); }
      if (k.status === 'Up') { r.rang.add(Number(line)); r.answered ??= Number(line); r.answeredAt ??= this.now(); }
    }
    r.ringing = [...new Set(r.ringing)];
    // L'appel est pris sans qu'aucun poste ait décroché : menu, annonce, messagerie, file ou numéro extérieur.
    r.auto = r.kind === 'route' && me?.status === 'Up' && r.answered === null;
    if (!me) { this.close(r); return; }
    if (r.kind === 'route' && r.answeredAt && this.now() - r.answeredAt >= AFTER_ANSWER * 1000) await this.hangup(r);
  }

  async stop(user: AuthUser, id: string) {
    const c = await this.client(user, id), r = this.runs.get(c.id);
    if (!r) return null;
    if (!r.end) { await this.refresh(r); if (!r.end) { r.stopped = true; await this.hangup(r, true); } }
    return this.view(r);
  }

  // Touche tapée par l'appelant (SVI). Elle doit arriver sur la jambe qui parcourt la route,
  // la première ouverte par Wazo après la nôtre, et non sur l'appel suivi par Telora.
  async keys(user: AuthUser, id: string, digit: string) {
    const c = await this.client(user, id), r = this.runs.get(c.id);
    if (!r || r.end || r.kind !== 'route') throw new ConflictException('Aucun essai de route en cours');
    const leg = this.mine(r, await this.calls(r)).filter((k) => k.call_id !== r.id && !k.line_id)
      .sort((a, b) => Date.parse(a.creation_time) - Date.parse(b.creation_time))[0];
    if (!leg) throw new ConflictException('L’appel est déjà terminé');
    await this.wazo.put(`/calld/1.0/calls/${enc(leg.call_id)}/dtmf?digits=${enc(digit)}`, undefined, c.t);
    return this.view(r);
  }

  private async hangup(r: Run, loud = false) {
    if (r.end) return;
    try { await this.wazo.del(`/calld/1.0/calls/${enc(r.id)}`, r.t); }
    catch (e) {
      // Déjà raccroché : rien à faire. Sinon l'essai reste « en cours » pour pouvoir réessayer.
      const left = await this.calls(r).then((l) => l.some((k) => k.call_id === r.id), () => true);
      if (left) {
        this.log.error(`Raccrocher ${r.id} : ${(e as Error).message}`);
        // Wazo coupe seul à la durée maximale (TIMEOUT) : ne pas bloquer les essais suivants au-delà.
        if (this.now() - r.at < r.max * 1000) { r.stopped = false; if (loud) throw e; return; }
      }
    }
    this.close(r);
  }
  private close(r: Run) { r.end = this.now(); r.ringing = []; clearTimeout(r.timer); }

  private view(r: Run): TestView {
    const leg = (n: number): Leg => r.legs.get(n) ?? { lineId: n, ext: '', who: 'Poste inconnu' };
    return { id: r.id, kind: r.kind, ref: r.ref, label: r.label, by: r.by, running: !r.end, elapsed: Math.round(((r.end ?? this.now()) - r.at) / 1000), max: r.max,
      ringing: r.ringing.map(leg), rang: [...r.rang].map(leg), answered: r.answered === null ? null : leg(r.answered), auto: r.auto, stopped: r.stopped };
  }
}
