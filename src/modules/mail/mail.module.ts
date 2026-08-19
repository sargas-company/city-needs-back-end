import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { PrismaModule } from 'src/prisma/prisma.module';

import { MailProcessor } from './mail.processor';
import { MailService } from './mail.service';
import { MAIL_PROVIDER } from './providers/mail-provider.interface';
import { SendgridProvider } from './providers/sendgrid.provider';

@Module({
  imports: [BullModule.registerQueue({ name: 'mail' }), PrismaModule],
  providers: [
    MailService,
    MailProcessor,
    SendgridProvider,
    { provide: MAIL_PROVIDER, useExisting: SendgridProvider },
  ],
  exports: [MailService],
})
export class MailModule {}
