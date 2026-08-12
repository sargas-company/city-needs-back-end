import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';

import { MailJobPayload } from './mail.types';

@Injectable()
export class MailService {
  constructor(@InjectQueue('mail') private readonly mailQueue: Queue<MailJobPayload>) {}

  async sendVerificationEmail(to: string, link: string): Promise<void> {
    await this.enqueue({ kind: 'verification', to, link });
  }

  async sendPasswordResetEmail(to: string, link: string): Promise<void> {
    await this.enqueue({ kind: 'password-reset', to, link });
  }

  // `link` is the "this wasn't me" reset link; the mail is still worth sending without it.
  async sendPasswordChangedEmail(to: string, link?: string): Promise<void> {
    await this.enqueue({ kind: 'password-changed', to, changedAt: new Date().toUTCString(), link });
  }

  private async enqueue(payload: MailJobPayload): Promise<void> {
    await this.mailQueue.add(payload.kind, payload, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 3000 },
      removeOnComplete: true,
      removeOnFail: 1000,
    });
  }
}
