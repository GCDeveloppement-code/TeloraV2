import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { DevicesModule } from '../devices/devices.module';
import { OpsController } from './ops.controller';
import { OpsService } from './ops.service';

@Module({ imports: [ClientsModule, DevicesModule], controllers: [OpsController], providers: [OpsService] })
export class OpsModule {}
