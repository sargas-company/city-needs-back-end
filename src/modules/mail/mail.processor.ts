import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { Job } from 'bullmq';

import { passwordResetTemplate, verificationTemplate } from './mail.templates';
import { MailJobPayload } from './mail.types';
import { MAIL_PROVIDER, MailProvider } from './providers/mail-provider.interface';

@Processor('mail', { concurrency: 5 })
export class MailProcessor extends WorkerHost {
  private readonly logger = new Logger(MailProcessor.name);

  constructor(@Inject(MAIL_PROVIDER) private readonly provider: MailProvider) {
    super();
  }

  async process(job: Job<MailJobPayload>): Promise<void> {
    const { kind, to, link } = job.data;

    if (kind === 'verification') {
      await this.provider.send({
        to,
        subject: 'Verify your email',
        html: verificationTemplate(link),
      });
    } else {
      await this.provider.send({
        to,
        subject: 'Reset your password',
        html: passwordResetTemplate(link),
      });
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, err: Error) {
    this.logger.error(`Mail job ${job.id} failed (attempt ${job.attemptsMade}): ${err.message}`);
  }
}
