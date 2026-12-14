import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { WazoService } from '../wazo/wazo.service';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import type { AuthUser } from '../auth/auth.types';
import { CODECS } from './trunk.rules';
import { buildSections, checkLineInput, inherited, LINE_KEYS, readLine, type LSec, type Row } from './line-sip.rules';

// Avancé d'une ligne SIP (comptes GC) : DTMF, NAT, chiffrement, T.38, minuteries,
// restrictions d'adresses, nombre d'appareils, codecs et transport. Lu et écrit
// directement dans l'endpoint Wazo : rien n'est stocké dans Telora.
type Ctx = { id: string; t: string; user: AuthUser; ip: string };
const full = (u: any) => `${u?.firstname ?? ''} ${u?.lastname ?? ''}`.trim();

@Injectable()
export class LineSipService {
  constructor(private wazo: WazoService, private audit: AuditService, private clients: ClientsService) {}

  private async ctx(user: AuthUser, id: string, ip = ''): Promise<Ctx> {
    if (user.kind !== 'GC') throw new ForbiddenException('Réservé aux équipes GC');
    const c = (await this.clients.get(user, id)) as any;
    return { id: c.id, t: c.wazoTenantUuid, user, ip };
  }
  // La ligne doit appartenir au tenant du client (sinon 404) et être une ligne SIP.
  private async load(x: Ctx, lineId: number) {
    const line = await this.wazo.get<any>(`/confd/1.1/lines/${lineId}`, x.t).catch(() => { throw new NotFoundException('Ligne introuvable'); });
    if (!line?.endpoint_sip?.uuid) throw new BadRequestException('Ce n’est pas une ligne SIP');
    const ep = await this.wazo.get<any>(`/confd/1.1/endpoints/sip/${line.endpoint_sip.uuid}`, x.t);
    return { line, ep };
  }
  private label = (line: any) => `Ligne ${line.extensions?.[0]?.exten ?? line.id}${line.users?.[0] ? ` (${full(line.users[0])})` : ''}`;
  private transports = async () => ((await this.wazo.get<{ items: any[] }>('/confd/1.1/sip/transports').catch(() => ({ items: [] })))?.items ?? []).map((t) => ({ uuid: String(t.uuid), name: String(t.name ?? t.uuid) }));

  async read(user: AuthUser, id: string, lineId: number) {
    const x = await this.ctx(user, id);
    const { line, ep } = await this.load(x, lineId);
    const tpls = await Promise.all((ep.templates ?? []).map((g: any) => this.wazo.get<any>(`/confd/1.1/endpoints/sip/templates/${g.uuid}`, x.t).catch(() => null)));
    const r = readLine(ep);
    return {
      line: { id: line.id, ext: line.extensions?.[0]?.exten ?? '', who: line.users?.[0] ? full(line.users[0]) : 'Ligne libre', sip: ep.name ?? '' },
      templates: (ep.templates ?? []).map((g: any) => String(g.label ?? g.uuid)), tpl: inherited(tpls.filter(Boolean)),
      own: r.own, foreign: r.foreign, codecs: r.codecs, transport: ep.transport?.uuid ?? null, transports: await this.transports(),
      keys: LINE_KEYS, allCodecs: CODECS,
    };
  }

  async save(user: AuthUser, id: string, lineId: number, b: { opts?: Partial<Record<LSec, Row[]>>; codecs: string[]; transport?: string | null }, ip: string) {
    const x = await this.ctx(user, id, ip);
    let input: ReturnType<typeof checkLineInput>;
    try { input = checkLineInput(b.opts, b.codecs); } catch (e) { throw new BadRequestException((e as Error).message); }
    const { line, ep } = await this.load(x, lineId);
    let transport = ep.transport?.uuid ?? null;
    if (b.transport !== undefined && b.transport !== transport) {
      if (b.transport !== null && !(await this.transports()).some((t) => t.uuid === b.transport)) throw new BadRequestException('Transport inconnu');
      transport = b.transport;
    }
    const before = readLine(ep);
    const body = {
      name: ep.name, label: ep.label, templates: (ep.templates ?? []).map((g: any) => ({ uuid: g.uuid })), transport: transport ? { uuid: transport } : null,
      auth_section_options: ep.auth_section_options ?? [], identify_section_options: ep.identify_section_options ?? [],
      registration_section_options: ep.registration_section_options ?? [], registration_outbound_auth_section_options: ep.registration_outbound_auth_section_options ?? [],
      outbound_auth_section_options: ep.outbound_auth_section_options ?? [],
      ...buildSections(ep, input.opts, input.codecs),
    };
    const target = this.label(line);
    try {
      await this.wazo.put(`/confd/1.1/endpoints/sip/${ep.uuid}`, body, x.t);
      await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action: 'Ligne SIP modifiée', target, clientId: x.id, ip: x.ip,
        before: { ...before.own, codecs: before.codecs, transport: ep.transport?.uuid ?? null }, after: { ...input.opts, codecs: input.codecs, transport } });
    } catch (e) {
      await this.audit.log({ actorId: x.user.id, actorName: x.user.name, action: 'Ligne SIP modifiée', target, clientId: x.id, ip: x.ip, ok: false, after: { erreur: (e as Error).message } });
      throw e;
    }
    return this.read(user, id, lineId);
  }
}
