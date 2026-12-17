import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { PhonebookController } from './phonebook.controller';
import { PhonebookService } from './phonebook.service';

@Module({ imports: [ClientsModule], controllers: [PhonebookController], providers: [PhonebookService], exports: [PhonebookService] })
export class PhonebookModule {}
