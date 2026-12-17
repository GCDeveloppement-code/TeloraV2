import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { RpsController } from './rps.controller';
import { RpsService } from './rps.service';

@Module({ imports: [ClientsModule], controllers: [RpsController], providers: [RpsService], exports: [RpsService] })
export class RpsModule {}
