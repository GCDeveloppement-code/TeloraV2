// Temps de réponse et erreurs de Telora, comptés sur les vraies requêtes puis relevés chaque minute.
import type { NextFunction, Request, Response } from 'express';

let times: number[] = [], errors = 0;
export function httpTimer(_q: Request, res: Response, next: NextFunction) {
  const t = performance.now();
  res.once('finish', () => { if (times.length < 20_000) times.push(performance.now() - t); if (res.statusCode >= 500) errors++; });
  next();
}
// p95 : 95 requêtes sur 100 ont répondu plus vite.
export function takeHttp() {
  const l = times.sort((a, b) => a - b), e = errors; times = []; errors = 0;
  return { p95: l.length ? l[Math.min(l.length - 1, Math.floor(l.length * 0.95))] : null, errors: e, n: l.length };
}
