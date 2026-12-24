import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { ConfigModule } from '../config/config.module';
import { OpsModule } from '../ops/ops.module';
import { PortalAccessService } from './portal-access.service';
import { PortalAdminController, PortalController, PortalEntryController } from './portal.controller';
import { PortalCallsService } from './portal-calls.service';
import { PortalGuard } from './portal.guard';
import { PortalService } from './portal.service';

@Module({ imports: [ClientsModule, ConfigModule, OpsModule], controllers: [PortalEntryController, PortalController, PortalAdminController], providers: [PortalAccessService, PortalService, PortalCallsService, PortalGuard] })
export class PortalModule {}
