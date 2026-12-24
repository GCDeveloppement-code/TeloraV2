import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { httpTimer } from './load/http-timer';

async function bootstrap() {
  for (const k of ['DATABASE_URL', 'TELORA_SECRET_KEY', 'APP_ORIGIN']) {
    if (!process.env[k]) throw new Error(`Variable ${k} manquante`);
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn', 'log'] });
  app.setGlobalPrefix('api');
  // Un seul proxy devant (nginx sur la machine) : l'IP reelle vient de X-Forwarded-For.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(httpTimer);
  app.use(helmet());
  app.use(cookieParser());
  // Plans d'appels envoyés par Synapse : jusqu'à 50 sites. Avant la limite générale, qui ne relit pas un corps déjà lu.
  app.useBodyParser('json', { limit: '10mb', type: (r) => !!r.url?.startsWith('/api/sync/') });
  app.useBodyParser('json', { limit: '512kb' });
  // Sons et musiques d'attente : fichier brut, 10 Mo au plus.
  app.useBodyParser('raw', { type: 'application/octet-stream', limit: '10mb' });
  // Import d'annuaire : CSV brut, 5 Mo au plus.
  app.useBodyParser('raw', { type: 'text/csv', limit: '5mb' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(3001, '0.0.0.0');
}
bootstrap();
