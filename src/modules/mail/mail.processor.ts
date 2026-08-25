import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { Job } from 'bullmq';

import {
  adminNeedNoMatchTemplate,
  adminNewNeedTemplate,
  passwordChangedTemplate,
  passwordResetTemplate,
  verificationTemplate,
} from './mail.templates';
import { MailJobPayload } from './mail.types';
import { MAIL_PROVIDER, MailProvider } from './providers/mail-provider.interface';

@Processor('mail', { concurrency: 5 })
export class MailProcessor extends WorkerHost {
  private readonly logger = new Logger(MailProcessor.name);

  constructor(@Inject(MAIL_PROVIDER) private readonly provider: MailProvider) {
    super();
  }

  async process(job: Job<MailJobPayload>): Promise<void> {
    const payload = job.data;

    switch (payload.kind) {
      case 'verification':
        await this.provider.send({
          to: payload.to,
          subject: 'Verify your email',
          html: verificationTemplate(payload.link),
        });
        return;
      case 'password-reset':
        await this.provider.send({
          to: payload.to,
          subject: 'Reset your password',
          html: passwordResetTemplate(payload.link),
        });
        return;
      case 'password-changed':
        await this.provider.send({
          to: payload.to,
          subject: 'Your password was changed',
          html: passwordChangedTemplate(payload.changedAt, payload.link),
        });
        return;
      case 'admin-new-need':
        await this.provider.send({
          to: payload.to,
          subject: `New Need: ${payload.need.title}`,
          html: adminNewNeedTemplate(payload.need, payload.link),
        });
        return;
      case 'admin-need-no-match':
        await this.provider.send({
          to: payload.to,
          subject: 'No businesses matched a new Need',
          html: adminNeedNoMatchTemplate(payload.need, payload.link),
        });
        return;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, err: Error) {
    this.logger.error(`Mail job ${job.id} failed (attempt ${job.attemptsMade}): ${err.message}`);
  }
}
