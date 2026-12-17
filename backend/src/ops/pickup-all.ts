import { Logger } from '@nestjs/common';
import type { WazoService } from '../wazo/wazo.service';

// Groupe d'interception « Tous » : par défaut, chacun peut intercepter l'appel
// de n'importe quel collègue. Il est créé et tenu à jour sans action manuelle
// (à la publication du plan, et à la lecture de l'écran Interception).
// Un groupe déjà présent qui s'appelle « tous » (casse libre) ou qui contient
// déjà tout le monde (intercepteurs et cibles) est adopté, jamais dupliqué.
// D'autres groupes d'interception restent possibles à côté.
export const ALL_PICKUP = 'Tous';
const log = new Logger('PickupAll');

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const ids = (l: any) => (l?.users ?? []).map((u: any) => String(u.uuid));
const covers = (l: any, uuids: string[]) => { const have = ids(l); return uuids.length > 0 && uuids.every((u) => have.includes(u)); };
const byName = (p: any) => String(p?.name ?? '').trim().toLowerCase() === ALL_PICKUP.toLowerCase();

// Quel groupe de la liste est le groupe automatique ? Le nom d'abord, sinon un groupe qui couvre tout le monde.
export function findAllPickup(list: any[], uuids: string[]): any | undefined {
  return list.find(byName) ?? list.find((p) => covers(p.interceptors, uuids) && covers(p.targets, uuids));
}

export async function allUserUuids(w: WazoService, tenant: string): Promise<string[]> {
  return ((await w.get<{ items: any[] }>('/confd/1.1/users?recurse=false', tenant))?.items ?? []).map((u) => String(u.uuid));
}

// Renvoie l'identifiant du groupe automatique (null s'il n'y a personne chez le client).
export async function syncAllPickup(w: WazoService, tenant: string): Promise<number | null> {
  const uuids = await allUserUuids(w, tenant);
  const list = (await w.get<{ items: any[] }>('/confd/1.1/callpickups', tenant))?.items ?? [];
  const found = findAllPickup(list, uuids);
  let id = found?.id as number | undefined;
  // Doublons du groupe automatique (même nom, ex. un « Tous » créé à côté d'un ancien « tous ») :
  // on garde le premier et on supprime les autres, sinon tout le monde serait dans deux groupes.
  if (id) {
    for (const d of list.filter((p) => p.id !== id && byName(p))) {
      await w.del(`/confd/1.1/callpickups/${d.id}`, tenant).then(() => log.log(`Doublon du groupe « ${d.name} » (${d.id}) supprimé`))
        .catch((e) => log.warn(`Suppression du doublon « ${d.name} » : ${(e as Error).message}`));
    }
  }
  if (!id) {
    if (!uuids.length) return null;
    const r = await w.post<any>('/confd/1.1/callpickups', { name: ALL_PICKUP, description: 'Géré automatiquement : tout le monde peut intercepter tout le monde', enabled: true }, tenant);
    id = r.id;
    log.log(`Groupe d'interception « ${ALL_PICKUP} » créé`);
  } else if (found.name !== ALL_PICKUP && byName(found)) {
    await w.put(`/confd/1.1/callpickups/${id}`, { name: ALL_PICKUP }, tenant).catch((e) => log.warn(`Renommage du groupe « ${found.name} » : ${(e as Error).message}`));
  }
  const cur = await w.get<any>(`/confd/1.1/callpickups/${id}`, tenant);
  const body = { users: uuids.map((uuid) => ({ uuid })) };
  if (!same(ids(cur?.interceptors), uuids)) await w.put(`/confd/1.1/callpickups/${id}/interceptors/users`, body, tenant);
  if (!same(ids(cur?.targets), uuids)) await w.put(`/confd/1.1/callpickups/${id}/targets/users`, body, tenant);
  return id ?? null;
}

// Ce groupe précis est-il le groupe automatique ? (pour refuser sa modification ou sa suppression)
export async function isAllPickup(w: WazoService, tenant: string, cur: any): Promise<boolean> {
  if (byName(cur)) return true;
  const uuids = await allUserUuids(w, tenant);
  return covers(cur?.interceptors, uuids) && covers(cur?.targets, uuids);
}
