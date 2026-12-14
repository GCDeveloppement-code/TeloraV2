import { randomBytes } from 'node:crypto';
import type { WazoService } from '../wazo/wazo.service';

// Réglages réseau d'un client dans Wazo, posés à sa création et vérifiés à chaque usage.
//
// Clé de provisioning : wazo-provd exige dans l'adresse une clé propre au client
// (http://serveur:8667/<clé>/). Sans elle, il ne donne aucune configuration, donc
// aucun mot de passe SIP. La clé dit aussi à quel client appartient un poste qui
// se présente : il arrive directement chez ce client, jamais chez un autre.
//
// NAT : les postes sont derrière le routeur du client. Le modèle SIP « global »
// du client fait répondre Asterisk à l'adresse publique vue (rewrite_contact,
// force_rport, rtp_symmetric), sinon le poste s'enregistre mais ne sonne pas.

export const newProvisioningKey = () => randomBytes(24).toString('base64url'); // 32 caractères sûrs dans une adresse

export async function provisioningKey(w: WazoService, t: string, create = true): Promise<string | null> {
  const cur = await w.provd<any>('GET', '/configure/provisioning_key', undefined, t).catch(() => null);
  const key: string | null = cur?.param?.value || null;
  if (key || !create) return key;
  const k = newProvisioningKey();
  await w.provd('PUT', '/configure/provisioning_key', { param: { value: k } }, t);
  return k;
}

const NAT: [string, string][] = [['rewrite_contact', 'yes'], ['force_rport', 'yes'], ['rtp_symmetric', 'yes'], ['direct_media', 'no']];
export async function natTemplate(w: WazoService, t: string): Promise<boolean> {
  const g = (await w.get<any>('/confd/1.1/endpoints/sip/templates?search=global&recurse=false', t).catch(() => null))?.items?.find((x: any) => x.label === 'global');
  if (!g) return false;
  const opts: [string, string][] = (g.endpoint_section_options ?? []).filter(([k]: [string]) => !NAT.some(([n]) => n === k));
  const same = NAT.every(([k, v]) => (g.endpoint_section_options ?? []).some(([a, b]: [string, string]) => a === k && b === v));
  if (!same) await w.put(`/confd/1.1/endpoints/sip/templates/${g.uuid}`, { ...g, endpoint_section_options: [...opts, ...NAT] }, t);
  return true;
}

export async function prepareTenant(w: WazoService, t: string) {
  await provisioningKey(w, t);
  // Wazo crée le modèle « global » juste après le client : on lui laisse un instant.
  for (let i = 0; i < 5 && !(await natTemplate(w, t).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 1000));
}
