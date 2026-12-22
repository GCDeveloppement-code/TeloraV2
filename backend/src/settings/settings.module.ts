import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { WazoAdminService } from './wazo-admin.service';

@Module({ imports: [AuthModule], controllers: [AdminController], providers: [AdminService, WazoAdminService] })
export class SettingsModule {}
