import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import twilio from 'twilio';

import { SmsMessage, SmsProvider } from './sms-provider.interface';

interface TwilioRestError {
  code?: number;
  status?: number;
  message?: string;
  moreInfo?: string;
  details?: unknown;
}

@Injectable()
export class TwilioProvider implements SmsProvider {
  private readonly logger = new Logger(TwilioProvider.name);
  private readonly client: ReturnType<typeof twilio>;

  constructor(private readonly config: ConfigService) {
    this.client = twilio(
      this.config.getOrThrow<string>('TWILIO_ACCOUNT_SID'),
      this.config.getOrThrow<string>('TWILIO_AUTH_TOKEN'),
    );
  }

  async send({ to, body }: SmsMessage): Promise<void> {
    try {
      await this.client.messages.create({
        body,
        from: this.config.getOrThrow<string>('TWILIO_PHONE_NUMBER'),
        to,
      });
    } catch (error: unknown) {
      const e = error as TwilioRestError;
      this.logger.error(
        `Twilio send failed for ${to}: code=${e?.code} status=${e?.status} message=${e?.message} moreInfo=${e?.moreInfo}`,
      );
      throw error;
    }
  }
}
