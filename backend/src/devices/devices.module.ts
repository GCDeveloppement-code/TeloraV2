import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ClientsModule } from '../clients/clients.module';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';

@Module({ imports: [ClientsModule, AuthModule], controllers: [DevicesController], providers: [DevicesService], exports: [DevicesService] })
export class DevicesModule {}
