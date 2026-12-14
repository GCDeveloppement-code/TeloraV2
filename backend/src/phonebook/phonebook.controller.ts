import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { IsEmail, IsOptional, IsString, Length, MaxLength, ValidateIf } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { PhonebookService } from './phonebook.service';

class BookDto { @IsString() @Length(1, 80) name: string; @IsOptional() @IsString() @MaxLength(200) description?: string; }
class ContactDto {
  @IsOptional() @IsString() @MaxLength(100) firstname?: string;
  @IsOptional() @IsString() @MaxLength(100) lastname?: string;
  @IsOptional() @IsString() @MaxLength(120) company?: string;
  @IsOptional() @IsString() @MaxLength(40) number?: string;
  @IsOptional() @IsString() @MaxLength(40) mobile?: string;
  @IsOptional() @ValidateIf((o) => !!o.email) @IsEmail() @MaxLength(200) email?: string;
}

// Annuaires téléphoniques d'un client : visibles sur les postes et utilisés
// pour afficher le nom des appelants. Toute modification est tracée.
@Controller('clients/:id/phonebooks')
export class PhonebookController {
  constructor(private books: PhonebookService) {}
  private ip = (r: Request) => r.ip ?? '';

  @Get() list(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.books.list(u, id); }
  @Post() create(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: BookDto, @Req() r: Request) { return this.books.create(u, id, b, this.ip(r)); }
  @Put(':book') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('book', ParseUUIDPipe) book: string, @Body() b: BookDto, @Req() r: Request) { return this.books.update(u, id, book, b, this.ip(r)); }
  @Delete(':book') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('book', ParseUUIDPipe) book: string, @Req() r: Request) { return this.books.remove(u, id, book, this.ip(r)); }

  @Get(':book/contacts')
  contacts(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('book', ParseUUIDPipe) book: string, @Query('search') search?: string, @Query('offset') offset?: string) {
    return this.books.contacts(u, id, book, { search, offset: Math.max(0, Number(offset) || 0) });
  }
  @Post(':book/contacts') add(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('book', ParseUUIDPipe) book: string, @Body() b: ContactDto, @Req() r: Request) { return this.books.addContact(u, id, book, b, this.ip(r)); }
  @Put(':book/contacts/:cid') edit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('book', ParseUUIDPipe) book: string, @Param('cid') cid: string, @Body() b: ContactDto, @Req() r: Request) { return this.books.updateContact(u, id, book, cid, b, this.ip(r)); }
  @Delete(':book/contacts/:cid') del(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('book', ParseUUIDPipe) book: string, @Param('cid') cid: string, @Req() r: Request) { return this.books.removeContact(u, id, book, cid, this.ip(r)); }

  // Import : fichier CSV brut (séparateur ; ou ,), 5 Mo au plus.
  @Post(':book/import') import(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('book', ParseUUIDPipe) book: string, @Body() body: Buffer, @Req() r: Request) { return this.books.importCsv(u, id, book, body, this.ip(r)); }
  @Get(':book/export')
  async export(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('book', ParseUUIDPipe) book: string, @Res() res: Response) {
    const f = await this.books.exportCsv(u, id, book);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Cache-Control': 'no-store' });
    res.send(f.body);
  }
}
