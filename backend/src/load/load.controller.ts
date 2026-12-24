import { Controller, Get, Query } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { LoadService } from './load.service';

// Charge du serveur : réservé aux équipes GC (contrôlé dans le service), lecture seule.
@Controller('admin/load')
export class LoadController {
  constructor(private load: LoadService) {}
  @Get() view(@CurrentUser() u: AuthUser) { return this.load.view(u); }
  @Get('curve') curve(@CurrentUser() u: AuthUser, @Query('k') k: string, @Query('r') r: string) { return this.load.curve(u, String(k), String(r)); }
}
