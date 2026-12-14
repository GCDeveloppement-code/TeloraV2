// Fiche utilisateur : numéro présenté en sortie, e-mail et mobile. Mêmes règles que
// le serveur (backend/src/config/user-fields.ts) : « default » suit la sortie du client,
// « anonymous » masque le numéro, sinon un numéro présenté à la place.
export const CID_DEFAULT = 'default', CID_ANON = 'anonymous';
const strip = (v: string) => v.replace(/[\s.\-()]/g, '');

export function normCid(v: string | null | undefined): string | null {
  const s = String(v ?? '').trim();
  if (!s || s === CID_DEFAULT) return CID_DEFAULT;
  if (s === CID_ANON) return CID_ANON;
  const inner = s.match(/<(\+?[0-9*#]+)>\s*$/)?.[1] ?? s;
  const n = strip(inner);
  const fr = n.startsWith('+33') ? '0' + n.slice(3) : n.startsWith('0033') ? '0' + n.slice(4) : n;
  if (/^0[1-9]\d{8}$/.test(fr)) return fr;
  if (/^\+[1-9]\d{7,14}$/.test(n)) return n;
  return null;
}
export function normMob(v: string | null | undefined): string | null {
  const n = strip(String(v ?? '').trim());
  if (!n) return '';
  return /^\+?\d{6,15}$/.test(n) ? n : null;
}
export function normMail(v: string | null | undefined): string | null {
  const s = String(v ?? '').trim();
  if (!s) return '';
  return s.length <= 254 && /^[^\s@"<>,;]+@[^\s@"<>,;]+\.[^\s@"<>,;]{2,}$/.test(s) ? s : null;
}
export const fmtTel = (v: string) => v.replace(/^(0\d)(\d{2})(\d{2})(\d{2})(\d{2})$/, '$1 $2 $3 $4 $5');
export const cidLabel = (v: string | undefined) => { const n = normCid(v); return n === CID_DEFAULT ? 'numéro principal' : n === CID_ANON ? 'masqué' : n ? fmtTel(n) : String(v ?? ''); };

export type UserLineErr = { cid: string; email: string; mob: string };
export function userLineErrors(o: { cid?: string; email?: string; mob?: string } | undefined): UserLineErr {
  return {
    cid: o?.cid !== undefined && normCid(o.cid) === null ? 'Numéro présenté : 10 chiffres, par exemple 02 41 63 55 70.' : '',
    email: o?.email !== undefined && normMail(o.email) === null ? 'Adresse e-mail invalide.' : '',
    mob: o?.mob !== undefined && normMob(o.mob) === null ? 'Mobile : chiffres seulement, par exemple 06 12 34 56 78.' : '',
  };
}

// Différences publiées / brouillon, pour la liste des changements.
export function userLineDiff(a: any, b: any): string[] {
  const ch: string[] = [];
  if (!b) return ch;
  if (b.cid !== undefined && normCid(a?.cid ?? CID_DEFAULT) !== normCid(b.cid)) ch.push('numéro présenté : ' + cidLabel(b.cid));
  if (b.email !== undefined && normMail(a?.email ?? '') !== normMail(b.email)) ch.push(String(b.email).trim() ? 'e-mail ' + String(b.email).trim() : 'e-mail retiré');
  if (b.mob !== undefined && normMob(a?.mob ?? '') !== normMob(b.mob)) ch.push(String(b.mob).trim() ? 'mobile ' + String(b.mob).trim() : 'mobile retiré');
  return ch;
}

export type CidOpt = { v: string; l: string; sub: string; on: boolean; pick: () => void };
export type UserLineVM = {
  key: string; cid: string; known: boolean; opts: CidOpt[]; setCid: (v: string) => void;
  email: string; setEmail: (v: string) => void; mob: string; setMob: (v: string) => void; err: UserLineErr;
};

// Modèle de vue de la fiche : numéros entrants du client en premier (sa ligne directe d'abord).
export function userLineVM(key: string, o: { cid?: string; email?: string; mob?: string } | undefined, nums: { num: string; type: string; d: any }[], mainNum: string, set: (p: Record<string, string>) => void): UserLineVM {
  const cur = normCid(o?.cid ?? CID_DEFAULT) ?? String(o?.cid ?? '');
  const main = normCid(mainNum);
  const sdas = (nums ?? []).map((n) => ({ v: normCid(n.num), n })).filter((x): x is { v: string; n: any } => !!x.v && x.v !== CID_DEFAULT && x.v !== CID_ANON && x.v !== main)
    .sort((a, b) => Number(b.n.d?.t === 'user' && b.n.d.id === key) - Number(a.n.d?.t === 'user' && a.n.d.id === key));
  const seen = new Set<string>();
  const opts: CidOpt[] = [{ v: CID_DEFAULT, l: 'Numéro principal', sub: main && main !== CID_DEFAULT ? fmtTel(main) : 'Celui de la sortie', on: false, pick: () => undefined }];
  for (const s of sdas) { if (seen.has(s.v)) continue; seen.add(s.v); opts.push({ v: s.v, l: fmtTel(s.v), sub: s.n.d?.t === 'user' && s.n.d.id === key ? 'Sa ligne directe' : s.n.type || 'Ligne directe', on: false, pick: () => undefined }); }
  opts.push({ v: CID_ANON, l: 'Masqué', sub: 'Numéro caché', on: false, pick: () => undefined });
  for (const x of opts) { x.on = x.v === cur; x.pick = () => set({ cid: x.v }); }
  return {
    key, cid: o?.cid ?? CID_DEFAULT, known: opts.some((x) => x.on), opts, setCid: (v) => set({ cid: v }),
    email: o?.email ?? '', setEmail: (v) => set({ email: v }), mob: o?.mob ?? '', setMob: (v) => set({ mob: v }), err: userLineErrors(o),
  };
}
