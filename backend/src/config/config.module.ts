import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { ConfigController } from './config.controller';
import { ConfigService } from './config.service';
import { SettingsModule } from '../settings/settings.module';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';

@Module({ imports: [ClientsModule, SettingsModule], controllers: [ConfigController, TemplatesController], providers: [ConfigService, TemplatesService], exports: [ConfigService] })
export class ConfigModule {}
