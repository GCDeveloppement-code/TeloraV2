// Numéros d'urgence français : un numéro interne identique ferait sonner un
// collègue au lieu des secours. Telora ne les attribue jamais et les refuse.
export const EMERGENCY = ['15', '17', '18', '112', '114', '115', '116000', '116117', '119', '191', '196', '197'] as const;

export const isEmergency = (exten: string | null | undefined) => !!exten && (EMERGENCY as readonly string[]).includes(String(exten).trim());

// Plages de numéros internes de start à end, sans les numéros d'urgence.
export function userRanges(start: number, end: number) {
  const out: { start: string; end: string }[] = [];
  let from: number | null = null;
  for (let n = start; n <= end + 1; n++) {
    const free = n <= end && !isEmergency(String(n));
    if (free && from === null) from = n;
    if (!free && from !== null) { out.push({ start: String(from), end: String(n - 1) }); from = null; }
  }
  return out;
}

// Numéros internes d'un brouillon qui tombent sur un numéro d'urgence.
export function emergencyExtens(data: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'ext' && typeof x === 'string' && isEmergency(x)) found.add(x); else walk(x); }
  };
  walk(data);
  return [...found];
}
