import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { LocauxController } from './locaux.controller';
import { LocauxService } from './locaux.service';

@Module({ imports: [ClientsModule], controllers: [LocauxController], providers: [LocauxService] })
export class LocauxModule {}
