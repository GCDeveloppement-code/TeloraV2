// Chaîne des configurations wazo-provd d'un poste :
//   telora-<poste>  (propre au poste : mot de passe, heure, réglages du poste)
//     -> telora-cli-<tenant>  (réglages communs aux postes du client)
//       -> defaultconfigdevice  (Wazo : mot de passe commun, annuaire...)
// wazo-provd applique les parents puis l'enfant : le poste l'emporte sur le client,
// qui l'emporte sur Wazo.
import type { WazoService } from '../wazo/wazo.service';
import { applyLevel, DEFAULT_SET, DEFAULTS_MARK, newClientPhones, readLevel } from './phone-settings';

export const ROOT = 'defaultconfigdevice';
export const clientCfgId = (tenant: string) => `telora-cli-${tenant}`;

type Provd = Pick<WazoService, 'provd'>;
// Configuration du client, créée au premier besoin avec les réglages
// de départ choisis dans Admin (d'origine : langue française, tonalités françaises...).
export async function ensureClientCfg(w: Provd, tenant: string): Promise<string> {
  const id = clientCfgId(tenant);
  const cur = await w.provd<any>('GET', `/cfg_mgr/configs/${id}`).catch(() => null);
  if (!cur?.config) {
    const def = newClientPhones();
    await w.provd('POST', '/cfg_mgr/configs', { config: { id, label: `Telora client ${tenant}`, X_type: 'internal', parent_ids: [ROOT],
      raw_config: { ...applyLevel({}, 'client', def.set, def.raw), [DEFAULTS_MARK]: 1 }, deletable: true } });
  } else if (!cur.config.raw_config?.[DEFAULTS_MARK]) {
    // Ancien client : les valeurs par défaut passent sous ce qui a déjà été choisi. Sa
    // sonnerie ne change pas toute seule : la sonnerie Telora est pour les nouveaux clients.
    const lv = readLevel(cur.config.raw_config); const { y_ring: _ring, ...def } = DEFAULT_SET;
    const next = { ...applyLevel(cur.config.raw_config, 'client', { ...def, ...lv.set }, lv.raw), [DEFAULTS_MARK]: 1 };
    await w.provd('PUT', `/cfg_mgr/configs/${id}`, { config: { ...cur.config, raw_config: next } }).catch(() => undefined);
  }
  return id;
}

// Parents d'une configuration de poste : la configuration du client remplace
// « defaultconfigdevice » ; un autre modèle posé dans Wazo reste, derrière le client.
export function withClientParent(parents: string[] | null | undefined, cli: string): string[] {
  const p = (parents ?? []).filter((x) => x && x !== cli && x !== ROOT);
  return [cli, ...p];
}

// Identifiants d'administration effectifs : premier niveau de la chaîne qui en a.
export async function effectiveCreds(w: Provd, startId: string, maxDepth = 6): Promise<Record<string, unknown>> {
  let ids = [startId]; const seen = new Set<string>();
  for (let d = 0; d < maxDepth && ids.length; d++) {
    const next: string[] = [];
    for (const id of ids) {
      if (seen.has(id)) continue; seen.add(id);
      const c = (await w.provd<any>('GET', `/cfg_mgr/configs/${id}`).catch(() => null))?.config;
      if (!c) continue;
      if (c.raw_config?.admin_password) return c.raw_config;
      next.push(...(c.parent_ids ?? []));
    }
    ids = next;
  }
  return {};
}
