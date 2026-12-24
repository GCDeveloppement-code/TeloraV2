import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { WazoModule } from './wazo/wazo.module';
import { ClientsModule } from './clients/clients.module';
import { ConfigModule } from './config/config.module';
import { OpsModule } from './ops/ops.module';
import { AccountsModule } from './accounts/accounts.module';
import { PhonebookModule } from './phonebook/phonebook.module';
import { DevicesModule } from './devices/devices.module';
import { SyncModule } from './sync/sync.module';
import { RpsModule } from './rps/rps.module';
import { LocauxModule } from './locaux/locaux.module';
import { SettingsModule } from './settings/settings.module';
import { PortalModule } from './portal/portal.module';
import { HealthController } from './health/health.controller';
import { AlertsModule } from './alerts/alerts.module';
import { ParcModule } from './parc/parc.module';
import { LoadModule } from './load/load.module';
import { AlertThrottlerGuard } from './auth/alert-throttler.guard';
import { SessionGuard } from './auth/session.guard';
import { OriginMiddleware } from './common/origin.middleware';

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]), PrismaModule, AuditModule, AuthModule, SettingsModule, WazoModule, ClientsModule, ConfigModule, OpsModule, AccountsModule, PhonebookModule, DevicesModule, SyncModule, RpsModule, LocauxModule, AlertsModule, ParcModule, PortalModule, LoadModule],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: AlertThrottlerGuard },
    // Tout est ferme par defaut : une route n'est publique que si elle le dit.
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
})
export class AppModule implements NestModule {
  configure(c: MiddlewareConsumer) { c.apply(OriginMiddleware).forRoutes('*'); }
}
