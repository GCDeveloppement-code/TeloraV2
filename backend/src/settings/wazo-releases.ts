// Notes de version de Wazo, lues dans le dépôt public du site wazo-platform.org (fichiers Markdown).
// Ce fichier ne fait que lire du texte : il ressort en texte simple, jamais en HTML.

import { FR } from './wazo-fr';

export interface Note { k: string; t: string; fr?: boolean } // k : ce qui est touché, vide si inconnu ; fr : texte traduit
export interface Release { v: string; date: string; before: Note[]; parts: { l: string; items: Note[] }[] }

// Ce qui est touché, dit comme dans Telora. Le premier motif trouvé l'emporte.
const THEMES: [RegExp, string][] = [
  [/provision|snom|yealink|\bdevices?\b/i, 'Postes'], [/record/i, 'Enregistrement'], [/call logs?|call-logd|\bcdr/i, 'Journal d’appels'], [/voicemail/i, 'Messagerie'],
  [/director|\bdird\b/i, 'Annuaires'], [/webhook|plugin/i, 'Webhooks et extensions'], [/chat|messaging|multi-channel|presence/i, 'Messagerie instantanée'], [/webrtc|mobile/i, 'Mobile et navigateur'],
  [/group|switchboard|agent|queue|contact center/i, 'Groupes et files'], [/trunk|caller id|\bsip\b/i, 'Lignes et trunks'], [/\bauth|user auth/i, 'Connexion'], [/upgrade/i, 'Mise à jour'],
  [/calld|call|diversion|agid|dialplan/i, 'Appels'], [/asterisk|telephony/i, 'Asterisk'], [/confd|config/i, 'Configuration'],
];
const service = (s: string) => s.match(/\bwazo-[a-z-]+/)?.[0] ?? '';
const theme = (k: string) => THEMES.find(([re]) => re.test(k))?.[1] ?? (k ? 'Serveur' : '');

const V = /^\d{2}\.\d{2}$/;
const rank = (v: string) => (V.test(v) ? Number(v.replace('.', '')) : NaN);
export const newer = (a: string, b: string) => rank(a) > rank(b);

const plain = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').replace(/\s+/g, ' ').trim();

// Une puce Markdown par note, lignes de suite comprises. Les paragraphes hors puce sont ignorés.
export function bullets(md: string): Note[] {
  const out: string[] = [];
  let open = false;
  for (const line of md.split('\n')) {
    const m = line.match(/^\s*[-*] +(.*)$/);
    if (m) { out.push(m[1]); open = true; }
    else if (open && /^\s+\S/.test(line)) out[out.length - 1] += ` ${line.trim()}`;
    else open = false;
  }
  return out.map((s) => {
    const m = s.match(/^\*\*([^*]{1,60})\*\*\s*:\s*(.+)$/); const t = plain(m ? m[2] : s).replace(/ See the wazo-\S+ changelog\.$/, '');
    const k = theme(m ? plain(m[1]) : service(t) || (/^wazo directory/.test(t) ? 'dird' : ''));
    return FR[t] ? { k, t: FR[t], fr: true } : { k, t };
  }).filter((n) => n.t);
}

// Titre « ## … » puis son contenu, dans l'ordre du fichier.
const sections = (md: string) => md.split(/^## /m).slice(1).map((s) => { const i = s.indexOf('\n'); return i < 0 ? { h: s.trim(), body: '' } : { h: s.slice(0, i).trim(), body: s.slice(i + 1) }; });

// upgrade_notes.md : une partie par version, la plus récente en premier.
export function upgradeNotes(md: string): { v: string; before: Note[] }[] {
  return sections(md).map((s) => ({ v: s.h.split(' ')[0], before: bullets(s.body) })).filter((s) => V.test(s.v));
}

const PARTS: [RegExp, string][] = [[/^security/i, 'Sécurité'], [/^bug fixes/i, 'Corrections'], [/^new features/i, 'Nouveautés'], [/^performance/i, 'Performances'], [/^(technical|maintenance|changelog)/i, 'Technique']];
// sprint-review-AANN.md : null tant que la version n'est pas annoncée.
export function review(md: string, now = new Date()): Pick<Release, 'date' | 'parts'> | null {
  const head = md.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  const date = head.match(/^date:\s*["']?(\d{4}-\d{2}-\d{2})/m)?.[1];
  if (!date || !/^status:\s*published\s*$/m.test(head) || date > now.toISOString().slice(0, 10)) return null;
  const found = sections(md);
  const parts = PARTS.map(([re, l]) => ({ l, items: found.filter((s) => re.test(s.h)).flatMap((s) => bullets(s.body)) })).filter((p) => p.items.length);
  return { date, parts };
}

const SRC = 'https://raw.githubusercontent.com/wazo-platform/wazo-platform.org/master/website';
export type Fetcher = (url: string) => Promise<string | null>; // null : fichier absent
const web: Fetcher = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: 'error' }).catch(() => { throw new Error('Site de Wazo injoignable'); });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Site de Wazo : réponse ${r.status}`);
  return r.text();
};

// Les dernières versions publiées, de la plus récente à la plus ancienne (environ un an).
export async function readReleases(get: Fetcher = web, now = new Date(), max = 12): Promise<Release[]> {
  const notes = upgradeNotes((await get(`${SRC}/uc-doc/upgrade/upgrade_notes.md`)) ?? '').sort((a, b) => rank(b.v) - rank(a.v)).slice(0, max + 1);
  const all = await Promise.all(notes.map(async ({ v, before }) => {
    const md = await get(`${SRC}/release-notes/sprint-review-${v.replace('.', '')}.md`);
    const r = md && review(md, now);
    return r ? { v, before, ...r } : null;
  }));
  const out = all.filter((r): r is Release => !!r).slice(0, max);
  if (!out.length) throw new Error('Notes de version de Wazo illisibles');
  return out;
}
