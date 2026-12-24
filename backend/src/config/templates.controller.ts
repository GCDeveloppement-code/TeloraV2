import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, Length, MaxLength, ValidateNested } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { TemplatesService } from './templates.service';

class PersonDto {
  @IsOptional() @IsString() @MaxLength(120) who?: string;
  @IsOptional() @IsString() @MaxLength(64) key?: string;
  @IsString() @MaxLength(32) role: string;
  @IsOptional() @IsString() @MaxLength(6) ext?: string;
}
class ApplyDto {
  @IsString() @MaxLength(32) template: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => PersonDto) people: PersonDto[];
  @IsBoolean() wire: boolean;
}
class SaveDto { @IsString() @Length(1, 40) name: string; @IsOptional() @IsString() @MaxLength(32) replace?: string; }

@Controller()
export class TemplatesController {
  constructor(private tpl: TemplatesService) {}
  @Get('templates') list(@CurrentUser() u: AuthUser) { return this.tpl.list(u); }
  @Post('clients/:id/template') @HttpCode(200)
  apply(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: ApplyDto, @Req() r: Request) { return this.tpl.apply(u, id, b, r.ip ?? ''); }
  @Post('clients/:id/template/save') @HttpCode(200)
  save(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: SaveDto, @Req() r: Request) { return this.tpl.save(u, id, b, r.ip ?? ''); }
}
