import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { IsArray, IsBoolean, IsObject, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { ConfigService } from './config.service';

class DraftDto { @IsObject() data: any; @IsOptional() @IsString() @MaxLength(40) seen?: string | null; }
class PublishDto { @IsOptional() @IsArray() changes?: { s: string; l: string }[]; }
class RestoreDto { @IsOptional() @IsBoolean() undo?: boolean; }
class CloseDto { @Matches(/^(1h|14|dem|man|m:\d{1,5}|at:\d{4}-\d{2}-\d{2}T\d{2}:\d{2})$/) until: string; @IsOptional() @IsString() @MaxLength(200) sound?: string; @IsOptional() @IsObject() dest?: any; }

// Configuration d'un client : lecture (publiée et brouillon), brouillon,
// publication vers Wazo, versions, fermeture immédiate et sons.
@Controller('clients/:id')
export class ConfigController {
  constructor(private cfg: ConfigService) {}

  @Get('config') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.cfg.get(u, id); }
  @Put('draft') draft(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: DraftDto) { return this.cfg.saveDraft(u, id, b.data, b.seen); }
  @Delete('draft') discard(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() r: Request) { return this.cfg.discard(u, id, r.ip ?? ''); }
  @Post('publish') @HttpCode(200) publish(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: PublishDto, @Req() r: Request) { return this.cfg.publish(u, id, b.changes ?? [], r.ip ?? ''); }
  @Post('versions/:vid/restore') @HttpCode(200) restore(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vid', ParseUUIDPipe) vid: string, @Body() b: RestoreDto, @Req() r: Request) { return this.cfg.restore(u, id, vid, b.undo === true, r.ip ?? ''); }
  @Post('closure') @HttpCode(200) close(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: CloseDto, @Req() r: Request) { return this.cfg.close(u, id, b.until, b.sound ?? null, r.ip ?? '', b.dest ?? null); }
  @Delete('closure') reopen(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() r: Request) { return this.cfg.reopen(u, id, r.ip ?? ''); }

  @Post('sounds') @HttpCode(200)
  upload(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('kind') kind: string, @Query('name') name: string, @Body() body: Buffer, @Req() r: Request) {
    return this.cfg.upload(u, id, kind === 'moh' ? 'moh' : 'ann', String(name ?? 'son').slice(0, 120), body, r.ip ?? '');
  }
  @Delete('sounds/:sid') removeSound(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('sid') sid: string, @Req() r: Request) {
    if (!/^(m|s):[\w./ -]{1,200}$/.test(sid)) return { ok: false };
    return this.cfg.removeSound(u, id, sid, r.ip ?? '');
  }
  // Messages d'une boîte vocale (id Wazo numérique, personnelle ou de groupe).
  @Get('voicemails/:vm/messages') vmMessages(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vm', ParseIntPipe) vm: number) { return this.cfg.vmMessages(u, id, vm); }
  @Get('voicemails/:vm/messages/:folder/:msg/audio')
  async vmAudio(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vm', ParseIntPipe) vm: number, @Param('folder') folder: string, @Param('msg') msg: string, @Query('dl') dl: string, @Req() r: Request, @Res() res: Response) {
    if (!/^\w{1,40}$/.test(folder) || !/^[\w.-]{1,80}$/.test(msg)) throw new NotFoundException();
    const f = await this.cfg.vmRecording(u, id, vm, folder, msg, r.ip ?? '');
    res.set({ 'Content-Type': /^audio\//.test(f.type) ? f.type : 'audio/wav', 'Cache-Control': 'no-store', 'Content-Disposition': `${dl ? 'attachment' : 'inline'}; filename="message-${msg}.wav"` });
    res.send(f.body);
  }
  @Delete('voicemails/:vm/messages/:folder/:msg')
  vmDelete(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('vm', ParseIntPipe) vm: number, @Param('folder') folder: string, @Param('msg') msg: string, @Req() r: Request) {
    if (!/^\w{1,40}$/.test(folder) || !/^[\w.-]{1,80}$/.test(msg)) throw new NotFoundException();
    return this.cfg.vmDelete(u, id, vm, folder, msg, r.ip ?? '');
  }
}
