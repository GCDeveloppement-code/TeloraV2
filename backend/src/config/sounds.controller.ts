import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { SoundsService } from './sounds.service';

// f : le fichier visé, une musique d'attente peut en compter plusieurs.
@Controller('clients/:id/sounds')
export class SoundsController {
  constructor(private snd: SoundsService) {}

  @Post() @HttpCode(200) add(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('kind') kind: string, @Query('name') name: string, @Body() body: Buffer, @Req() r: Request) { return this.snd.add(u, id, kind, String(name ?? ''), body, r.ip ?? ''); }
  @Put(':sid') replace(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('sid') sid: string, @Query('f') f: string, @Body() body: Buffer, @Req() r: Request) { return this.snd.replace(u, id, sid, String(f ?? ''), body, r.ip ?? ''); }
  @Delete(':sid') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('sid') sid: string, @Req() r: Request) { return this.snd.remove(u, id, sid, r.ip ?? ''); }
  @Get(':sid/info') info(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('sid') sid: string) { return this.snd.info(u, id, sid); }
  @Post(':sid/convert') @HttpCode(200) convert(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('sid') sid: string, @Req() r: Request) { return this.snd.convert(u, id, sid, r.ip ?? ''); }
  @Get(':sid/audio')
  async audio(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('sid') sid: string, @Query('f') f: string, @Res() res: Response) {
    const b = await this.snd.audio(u, id, sid, String(f ?? ''));
    res.set({ 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store', 'Content-Disposition': 'inline; filename="son.wav"' });
    res.send(b);
  }
}
