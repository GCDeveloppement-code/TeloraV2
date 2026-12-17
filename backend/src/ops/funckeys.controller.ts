import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { FK_ACTIONS, FK_TYPES, LABEL, LABEL_MAX, MAX_POS } from './funckeys.catalog';
import { FunckeysService } from './funckeys.service';
import { PhonebookService } from '../phonebook/phonebook.service';
import { OpsService } from './ops.service';

// Formulaire d'une touche. Volontairement à plat et fermé : le service reconstruit
// ensuite la destination Wazo type par type (voir funckeys.catalog.ts).
export class FunckeyDto {
  @IsIn(FK_TYPES as unknown as string[]) type: string;
  @IsOptional() @IsBoolean() blf?: boolean;
  @IsOptional() @IsString() @MaxLength(LABEL_MAX) @Matches(LABEL) label?: string;
  @IsOptional() @IsInt() @Min(1) @Max(2147483647) target?: number;
  @IsOptional() @IsIn(FK_ACTIONS) action?: string;
  @IsOptional() @IsString() @MaxLength(32) exten?: string;
  @IsOptional() @IsInt() @Min(1) @Max(99999) position?: number;
}
export class MoveDto { @IsInt() @Min(1) @Max(MAX_POS) from: number; @IsInt() @Min(1) @Max(MAX_POS) to: number; }

@Controller('clients/:id/funckeys')
export class FunckeysController {
  constructor(private keys: FunckeysService, private ops: OpsService, private book: PhonebookService) {}

  @Get()
  view(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('user') user?: string) {
    if (user && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user)) throw new BadRequestException();
    return this.keys.view(u, id, user ?? null);
  }

  @Put(':user/:pos')
  save(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('user', ParseUUIDPipe) user: string, @Param('pos', ParseIntPipe) pos: number, @Body() b: FunckeyDto, @Req() r: Request) {
    return this.keys.save(u, id, user, pos, b, r.ip ?? '');
  }

  @Delete(':user/:pos')
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('user', ParseUUIDPipe) user: string, @Param('pos', ParseIntPipe) pos: number, @Req() r: Request) {
    return this.keys.remove(u, id, user, pos, r.ip ?? '');
  }

  @Post(':user/move') @HttpCode(200)
  move(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('user', ParseUUIDPipe) user: string, @Body() b: MoveDto, @Req() r: Request) {
    return this.keys.move(u, id, user, b.from, b.to, r.ip ?? '');
  }

  // Supervision automatique des collègues (règle existante : jamais vers le poste lui-même).
  // Combiné sans fil : pas de touches, les collègues sont ajoutés à l'annuaire provisionné.
  @Post(':user/blf') @HttpCode(200)
  async blf(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('user', ParseUUIDPipe) user: string, @Req() r: Request) {
    if (await this.keys.isDect(u, id, user)) {
      const added = await this.book.addColleagues(u, id, r.ip ?? '');
      return { ...(await this.keys.view(u, id, user)), annuaire: added };
    }
    await this.ops.autoBlf(u, id, user, r.ip ?? '');
    return this.keys.view(u, id, user);
  }
}
