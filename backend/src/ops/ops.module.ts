import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { DevicesModule } from '../devices/devices.module';
import { OpsController } from './ops.controller';
import { OpsService } from './ops.service';
import { RaccordementController } from './raccordement.controller';
import { RaccordementService } from './raccordement.service';

@Module({ imports: [ClientsModule, DevicesModule], controllers: [OpsController, RaccordementController], providers: [OpsService, RaccordementService] })
export class OpsModule {}
