import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';
import { SyncKeyGuard } from './sync-key.guard';

@Module({ imports: [ClientsModule], controllers: [SyncController], providers: [SyncService, SyncKeyGuard] })
export class SyncModule {}
