import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { DevicesModule } from '../devices/devices.module';
import { OpsController } from './ops.controller';
import { OpsService } from './ops.service';
import { ForwardsController } from './forwards.controller';
import { ForwardsService } from './forwards.service';

@Module({ imports: [ClientsModule, DevicesModule], controllers: [OpsController, ForwardsController], providers: [OpsService, ForwardsService] })
export class OpsModule {}
