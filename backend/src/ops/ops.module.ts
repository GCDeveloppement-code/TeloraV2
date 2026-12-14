import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { DevicesModule } from '../devices/devices.module';
import { OpsController } from './ops.controller';
import { OpsService } from './ops.service';
import { FunckeysController } from './funckeys.controller';
import { FunckeysService } from './funckeys.service';
import { RaccordementController } from './raccordement.controller';
import { RaccordementService } from './raccordement.service';

@Module({ imports: [ClientsModule, DevicesModule], controllers: [OpsController, FunckeysController, RaccordementController], providers: [OpsService, FunckeysService, RaccordementService] })
export class OpsModule {}
