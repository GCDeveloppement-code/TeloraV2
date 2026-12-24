import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { ConfigModule } from '../config/config.module';
import { DevicesModule } from '../devices/devices.module';
import { OpsModule } from '../ops/ops.module';
import { RpsModule } from '../rps/rps.module';
import { PhoneFinisher } from './phone-finisher';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';
import { SyncKeyGuard } from './sync-key.guard';

@Module({ imports: [ClientsModule, ConfigModule, DevicesModule, OpsModule, RpsModule], controllers: [SyncController], providers: [SyncService, PhoneFinisher, SyncKeyGuard] })
export class SyncModule {}
