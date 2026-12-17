import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ClientsModule } from '../clients/clients.module';
import { RpsModule } from '../rps/rps.module';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';
import { ClockController } from './clock.controller';
import { ClockService } from './clock.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';
import { ProvHitController } from './prov-hit.controller';
import { ProvHitService } from './prov-hit.service';

@Module({ imports: [ClientsModule, AuthModule, RpsModule], controllers: [SettingsController, DevicesController, ClockController, ProvHitController], providers: [DevicesService, ClockService, SettingsService, ProvHitService], exports: [DevicesService] })
export class DevicesModule {}
