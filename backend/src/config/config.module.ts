import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { ConfigController } from './config.controller';
import { ConfigService } from './config.service';

@Module({ imports: [ClientsModule], controllers: [ConfigController], providers: [ConfigService], exports: [ConfigService] })
export class ConfigModule {}
