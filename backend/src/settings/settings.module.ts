import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { WazoAdminService } from './wazo-admin.service';
import { WazoUpdateService } from './wazo-update.service';

@Module({ imports: [AuthModule], controllers: [AdminController], providers: [AdminService, WazoAdminService, WazoUpdateService], exports: [AdminService] })
export class SettingsModule {}
