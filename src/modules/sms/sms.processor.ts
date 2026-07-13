import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';

import { SmsProvider, SMS_PROVIDER } from './providers/sms-provider.interface';
import { SmsJobPayload } from './sms.types';

// Twilio error codes that will never succeed on retry: bad/landline number, recipient
// unsubscribed (STOP), region not enabled, or bad credentials. Retrying wastes attempts (and,
// for paid sends, money) for no chance of success.
const PERMANENT_TWILIO_ERROR_CODES = new Set([21211, 21408, 21610, 21614, 20003]);

@Processor('sms', { concurrency: 5 })
export class SmsProcessor extends WorkerHost {
  private readonly logger = new Logger(SmsProcessor.name);

  constructor(@Inject(SMS_PROVIDER) private readonly provider: SmsProvider) {
    super();
  }

  async process(job: Job<SmsJobPayload>): Promise<void> {
    const { kind, to, body } = job.data;
    if (kind !== 'invite-business') return;

    try {
      await this.provider.send({ to, body });
    } catch (error: unknown) {
      const code = (error as { code?: number })?.code;
      if (code != null && PERMANENT_TWILIO_ERROR_CODES.has(code)) {
        throw new UnrecoverableError((error as Error).message);
      }
      throw error;
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, err: Error) {
    this.logger.error(`Sms job ${job.id} failed (attempt ${job.attemptsMade}): ${err.message}`);
  }
}
