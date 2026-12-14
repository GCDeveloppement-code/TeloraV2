import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ClientsModule } from '../clients/clients.module';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';
import { ClockController } from './clock.controller';
import { ClockService } from './clock.service';

@Module({ imports: [ClientsModule, AuthModule], controllers: [DevicesController, ClockController], providers: [DevicesService, ClockService], exports: [DevicesService] })
export class DevicesModule {}
