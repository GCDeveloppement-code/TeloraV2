import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { DevicesModule } from '../devices/devices.module';
import { OpsController } from './ops.controller';
import { OpsService } from './ops.service';
import { FunckeysController } from './funckeys.controller';
import { FunckeysService } from './funckeys.service';
import { RaccordementController } from './raccordement.controller';
import { RaccordementService } from './raccordement.service';
import { ForwardsController } from './forwards.controller';
import { ForwardsService } from './forwards.service';
import { FeaturesController } from './features.controller';
import { FeaturesService } from './features.service';

@Module({ imports: [ClientsModule, DevicesModule], controllers: [OpsController, FunckeysController, RaccordementController, ForwardsController, FeaturesController], providers: [OpsService, FunckeysService, RaccordementService, ForwardsService, FeaturesService] })
export class OpsModule {}
