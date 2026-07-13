import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { SMS_PROVIDER } from './providers/sms-provider.interface';
import { TwilioProvider } from './providers/twilio.provider';
import { SmsProcessor } from './sms.processor';
import { SmsService } from './sms.service';

@Module({
  imports: [BullModule.registerQueue({ name: 'sms' })],
  providers: [
    SmsService,
    SmsProcessor,
    TwilioProvider,
    { provide: SMS_PROVIDER, useExisting: TwilioProvider },
  ],
  exports: [SmsService],
})
export class SmsModule {}
