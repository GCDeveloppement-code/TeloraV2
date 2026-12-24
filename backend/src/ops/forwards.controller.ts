import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { ForwardsService, KINDS, type FwdKind } from './forwards.service';

// Destination d'un renvoi : un collègue, un groupe, la messagerie, ou un numéro saisi.
// Le numéro est revérifié côté serveur (format strict et règles anti-fraude).
class DestDto {
  @IsIn(['user', 'group', 'vm', 'ext']) type: 'user' | 'group' | 'vm' | 'ext';
  @ValidateIf((o) => o.type === 'user') @IsUUID() user?: string;
  @ValidateIf((o) => o.type === 'group') @IsInt() @Min(1) group?: number;
  @ValidateIf((o) => o.type === 'ext') @IsString() @MaxLength(32) @Matches(/^\+?[0-9 .()\-/]+$/, { message: 'Seuls les chiffres, les espaces et un + au début sont acceptés' }) number?: string;
}
class FwdDto {
  @IsBoolean() enabled: boolean;
  @IsOptional() @ValidateNested() @Type(() => DestDto) destination?: DestDto;
  @IsOptional() @IsBoolean() confirm?: boolean;
}
class AllDto {
  @ValidateNested() @Type(() => FwdDto) unconditional: FwdDto;
  @ValidateNested() @Type(() => FwdDto) busy: FwdDto;
  @ValidateNested() @Type(() => FwdDto) noanswer: FwdDto;
  @IsOptional() @IsBoolean() dnd?: boolean;
}
class StateDto { @IsIn(['ok', 'dnd']) state: 'ok' | 'dnd'; }
class RightDto { @IsBoolean() enabled: boolean; }
class CheckDto { @ValidateNested() @Type(() => DestDto) destination: DestDto; }

// Présence et renvois : glisser-déposer et inspecteur. Chaque écriture est tracée.
@Controller('clients/:id/ops/pres')
export class ForwardsController {
  constructor(private fw: ForwardsService) {}

  @Get('board')
  board(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.fw.board(u, id); }

  @Post(':user/check') @HttpCode(200)
  check(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('user', ParseUUIDPipe) user: string, @Body() b: CheckDto) { return this.fw.preview(u, id, user, b.destination); }

  @Put(':user/state')
  state(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('user', ParseUUIDPipe) user: string, @Body() b: StateDto, @Req() r: Request) { return this.fw.setState(u, id, user, b.state, r.ip ?? ''); }

  @Put(':user/forwards')
  all(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('user', ParseUUIDPipe) user: string, @Body() b: AllDto, @Req() r: Request) { return this.fw.setAll(u, id, user, b, r.ip ?? ''); }

  @Put(':user/forwards/:kind')
  one(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('user', ParseUUIDPipe) user: string, @Param('kind') kind: string, @Body() b: FwdDto, @Req() r: Request) {
    if (!(KINDS as string[]).includes(kind)) throw new NotFoundException();
    return this.fw.setOne(u, id, user, kind as FwdKind, b, r.ip ?? '');
  }

  // Droits d'appel vus depuis la personne : ce qu'elle peut appeler et les règles qui la concernent.
  @Get(':user/rights')
  rights(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('user', ParseUUIDPipe) user: string) { return this.fw.rights(u, id, user); }

  @Put(':user/rights/:perm')
  setRight(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('user', ParseUUIDPipe) user: string, @Param('perm', ParseIntPipe) perm: number, @Body() b: RightDto, @Req() r: Request) { return this.fw.setRight(u, id, user, perm, b.enabled, r.ip ?? ''); }
}
