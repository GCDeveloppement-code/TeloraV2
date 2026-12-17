import { ForbiddenException, Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

// Protection CSRF en plus du cookie SameSite=Strict : toute requete qui modifie
// quelque chose doit venir de l'origine exacte de Telora.
@Injectable()
export class OriginMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    // Synapse (serveur à serveur) : pas de cookie, donc pas de CSRF possible ; sa clé est vérifiée par SyncKeyGuard.
    if (req.originalUrl.startsWith('/api/sync/')) return next();
    // Appel interne du nginx de l'hôte : sans cookie, protégé par un secret (prov-hit.controller.ts).
    if (req.originalUrl.startsWith('/api/internal/')) return next();
    const expected = process.env.APP_ORIGIN;
    const origin = req.headers.origin;
    if (!expected || origin !== expected) throw new ForbiddenException('Origine refusée');
    next();
  }
}
