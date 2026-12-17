import { Logger } from '@nestjs/common';
import type { WazoService } from '../wazo/wazo.service';

// Groupe d'interception « Tous » : par défaut, chacun peut intercepter l'appel
// de n'importe quel collègue. Il est créé et tenu à jour sans action manuelle
// (à la publication du plan, et à la lecture de l'écran Interception).
// D'autres groupes d'interception restent possibles à côté.
export const ALL_PICKUP = 'Tous';
const log = new Logger('PickupAll');

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export async function syncAllPickup(w: WazoService, tenant: string): Promise<void> {
  const uuids = ((await w.get<{ items: any[] }>('/confd/1.1/users?recurse=false', tenant))?.items ?? []).map((u) => String(u.uuid));
  const list = (await w.get<{ items: any[] }>('/confd/1.1/callpickups', tenant))?.items ?? [];
  let id = list.find((p) => p.name === ALL_PICKUP)?.id as number | undefined;
  if (!id) {
    if (!uuids.length) return;
    const r = await w.post<any>('/confd/1.1/callpickups', { name: ALL_PICKUP, description: 'Géré automatiquement : tout le monde peut intercepter tout le monde', enabled: true }, tenant);
    id = r.id;
    log.log(`Groupe d'interception « ${ALL_PICKUP} » créé`);
  }
  const cur = await w.get<any>(`/confd/1.1/callpickups/${id}`, tenant);
  const ids = (l: any) => (l?.users ?? []).map((u: any) => String(u.uuid));
  const body = { users: uuids.map((uuid) => ({ uuid })) };
  if (!same(ids(cur?.interceptors), uuids)) await w.put(`/confd/1.1/callpickups/${id}/interceptors/users`, body, tenant);
  if (!same(ids(cur?.targets), uuids)) await w.put(`/confd/1.1/callpickups/${id}/targets/users`, body, tenant);
}
