'use client';
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    credentials: 'same-origin',
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (r.status === 401 && !/^\/(auth|portal)\b/.test(path)) { window.location.href = '/login'; throw new ApiError(401, 'Session expirée'); }
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
  if (!r.ok) {
    const m = data?.message;
    throw new ApiError(r.status, Array.isArray(m) ? m[0] : m || 'Erreur inattendue');
  }
  return data as T;
}
