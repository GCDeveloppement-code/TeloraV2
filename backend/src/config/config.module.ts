import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { ConfigController } from './config.controller';
import { ConfigService } from './config.service';
import { SettingsModule } from '../settings/settings.module';
import { SoundsController } from './sounds.controller';
import { SoundsService } from './sounds.service';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';

@Module({ imports: [ClientsModule, SettingsModule], controllers: [ConfigController, SoundsController, TemplatesController], providers: [ConfigService, SoundsService, TemplatesService], exports: [ConfigService] })
export class ConfigModule {}
