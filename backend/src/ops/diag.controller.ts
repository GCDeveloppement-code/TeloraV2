import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { DiagService } from './diag.service';

@Controller('clients/:id/ops/diag')
export class DiagController {
  constructor(private diag: DiagService) {}

  @Get('live')
  live(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.diag.live(u, id); }
}
