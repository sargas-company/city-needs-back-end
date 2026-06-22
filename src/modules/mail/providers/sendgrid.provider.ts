import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sgMail from '@sendgrid/mail';

import { MailMessage, MailProvider } from './mail-provider.interface';

@Injectable()
export class SendgridProvider implements MailProvider {
  private readonly logger = new Logger(SendgridProvider.name);

  constructor(private readonly config: ConfigService) {
    sgMail.setApiKey(this.config.getOrThrow<string>('SENDGRID_API_KEY'));
  }

  async send({ to, subject, html }: MailMessage): Promise<void> {
    try {
      await sgMail.send({
        to,
        from: {
          email: this.config.getOrThrow<string>('MAIL_FROM'),
          name: this.config.get<string>('MAIL_FROM_NAME') ?? 'City Needs',
        },
        subject,
        html,
      });
    } catch (error: unknown) {
      // SendGrid puts useful detail on error.response.body
      const detail = (error as { response?: { body?: unknown } })?.response?.body ?? String(error);
      this.logger.error(`SendGrid send failed for ${to}: ${JSON.stringify(detail)}`);
      throw error;
    }
  }
}
