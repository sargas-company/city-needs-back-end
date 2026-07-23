import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { RedisService } from 'src/redis/redis.service';

import { SmsJobPayload } from './sms.types';

const VENDOR_INVITE_DEDUP_TTL_SEC = 30 * 24 * 60 * 60; // 30 days

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(
    @InjectQueue('sms') private readonly smsQueue: Queue<SmsJobPayload>,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  async hasVendorInviteBeenSent(placeId: string): Promise<boolean> {
    return this.redis.exists(this.dedupKey(placeId));
  }

  async sendBusinessInviteSms(to: string, placeId: string): Promise<void> {
    if (!to) {
      this.logger.log(`invite skipped placeId=${placeId} (no contact)`);
      return;
    }

    try {
      const isNew = await this.redis.setNx(
        this.dedupKey(placeId),
        '1',
        VENDOR_INVITE_DEDUP_TTL_SEC,
      );
      if (!isNew) {
        this.logger.log(`invite deduped placeId=${placeId}`);
        return;
      }

      const appUrl = this.config.get<string>('APP_URL');
      const body = `A customer is looking for you on City Needs. Claim your free profile: ${appUrl}/sign-up or check City Needs website: https://www.cityneeds.ca/`;

      await this.enqueue({ kind: 'invite-business', to, body });
      this.logger.log(`vendor invite queued placeId=${placeId}`);
    } catch (error) {
      // Fire-and-forget: a failed enqueue must never affect the caller's response.
      this.logger.warn(`vendor invite enqueue failed placeId=${placeId}: ${String(error)}`);
    }
  }

  private dedupKey(placeId: string): string {
    return `vendor-invite:${placeId}`;
  }

  private async enqueue(payload: SmsJobPayload): Promise<void> {
    await this.smsQueue.add(payload.kind, payload, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 3000 },
      removeOnComplete: true,
      removeOnFail: 1000,
    });
  }
}
