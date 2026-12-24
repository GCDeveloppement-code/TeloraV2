import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { DevicesModule } from '../devices/devices.module';
import { PhonebookModule } from '../phonebook/phonebook.module';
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
import { LineSipController } from './line-sip.controller';
import { LineSipService } from './line-sip.service';
import { DiagController } from './diag.controller';
import { DiagService } from './diag.service';
import { CallTestController } from './call-test.controller';
import { CallTestService } from './call-test.service';

@Module({ imports: [ClientsModule, DevicesModule, PhonebookModule], controllers: [OpsController, FunckeysController, RaccordementController, ForwardsController, FeaturesController, LineSipController, DiagController, CallTestController], providers: [OpsService, FunckeysService, RaccordementService, ForwardsService, FeaturesService, LineSipService, DiagService, CallTestService], exports: [OpsService, ForwardsService, FunckeysService] })
export class OpsModule {}
