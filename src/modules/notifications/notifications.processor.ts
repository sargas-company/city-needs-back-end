import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BookingStatus,
  BusinessStatus,
  DevicePlatform,
  NeedNoMatchReason,
  NotificationType,
} from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { ApnsService } from 'src/apns/apns.service';
import { chunkArray } from 'src/common/utils/array.util';
import { FirebaseService } from 'src/firebase/firebase.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { NOTIFICATION_TEMPLATES } from './notification.templates';
import { MailService } from '../mail/mail.service';

const FCM_MAX_TOKENS = 500;

export interface NotificationJobPayload {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface BookingReminderJobPayload {
  bookingId: string;
  reminderKey: string;
}

export interface ReelDispatchJobPayload {
  reelId: string;
  businessId: string;
}

export interface ReelBatchJobPayload {
  reelId: string;
  businessId: string;
  userIds: string[];
}

export interface NeedCreatedDispatchJobPayload {
  needId: string;
  lat: number;
  lng: number;
  categoryId: string;
}

export interface NeedCreatedBatchJobPayload {
  needId: string;
  ownerUserIds: string[];
}

@Processor('notifications', {
  concurrency: 5,
})
export class NotificationsProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly firebaseService: FirebaseService,
    private readonly apnsService: ApnsService,
    private readonly configService: ConfigService,
    private readonly mailService: MailService,

    @InjectQueue('notifications')
    private readonly notificationQueue: Queue,
  ) {
    super();
  }

  async process(
    job: Job<
      | NotificationJobPayload
      | BookingReminderJobPayload
      | ReelDispatchJobPayload
      | ReelBatchJobPayload
      | NeedCreatedDispatchJobPayload
      | NeedCreatedBatchJobPayload
    >,
  ): Promise<void> {
    switch (job.name) {
      case 'booking-reminder':
        await this.processBookingReminder(job as Job<BookingReminderJobPayload>);
        return;
      case 'reel-notification-dispatch':
        await this.processReelDispatch(job as Job<ReelDispatchJobPayload>);
        return;
      case 'reel-notification-batch':
        await this.processReelBatch(job as Job<ReelBatchJobPayload>);
        return;
      case 'need-created-dispatch':
        await this.processNeedCreatedDispatch(job as Job<NeedCreatedDispatchJobPayload>);
        return;
      case 'need-created-batch':
        await this.processNeedCreatedBatch(job as Job<NeedCreatedBatchJobPayload>);
        return;
      default:
        break;
    }

    const { userId, type, title, body, data } = job.data as NotificationJobPayload;

    await this.sendPush(userId, { title, body, type, data });
  }

  private async processBookingReminder(job: Job<BookingReminderJobPayload>): Promise<void> {
    const { bookingId, reminderKey } = job.data;

    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, userId: true, status: true },
    });

    if (!booking) {
      this.logger.warn(`Booking ${bookingId} not found, skipping reminder ${reminderKey}`);
      return;
    }

    if (booking.status === BookingStatus.CANCELLED) {
      this.logger.log(`Booking ${bookingId} is cancelled, skipping reminder ${reminderKey}`);
      return;
    }

    const template = NOTIFICATION_TEMPLATES[NotificationType.BOOKING_REMINDER];
    let notificationId: string;

    try {
      const created = await this.prisma.notification.create({
        data: {
          userId: booking.userId,
          type: NotificationType.BOOKING_REMINDER,
          title: template.title,
          body: template.body,
          data: { bookingId, reminderKey },
        },
      });
      notificationId = created.id;
    } catch (error: unknown) {
      this.logger.error(
        `Failed to create reminder notification for booking ${bookingId}: ${String(error)}`,
      );
      return;
    }

    await this.sendPush(booking.userId, {
      title: template.title,
      body: template.body,
      type: NotificationType.BOOKING_REMINDER,
      data: { bookingId, reminderKey, notificationId },
    });

    this.logger.log(`Reminder ${reminderKey} sent for booking ${bookingId}`);
  }

  private async processReelDispatch(job: Job<ReelDispatchJobPayload>): Promise<void> {
    const { reelId, businessId } = job.data;

    const savedBusinesses = await this.prisma.savedBusiness.findMany({
      where: { businessId },
      select: { userId: true },
    });

    const userIds = savedBusinesses.map((sb) => sb.userId);

    if (userIds.length === 0) {
      this.logger.log(`No saved users for business ${businessId}, skipping reel notification`);
      return;
    }

    const batches = chunkArray(userIds, 100);

    for (let i = 0; i < batches.length; i++) {
      try {
        await this.notificationQueue.add(
          'reel-notification-batch',
          {
            reelId,
            businessId,
            userIds: batches[i],
          } satisfies ReelBatchJobPayload,
          {
            jobId: `reel-notification-${reelId}-batch-${i}`,
            attempts: 3,
            backoff: { type: 'exponential', delay: 3000 },
            removeOnComplete: true,
            removeOnFail: 1000,
          },
        );
      } catch (error: unknown) {
        this.logger.error(
          `Failed to create reel batch job ${i} for reel ${reelId}: ${String(error)}`,
        );
      }
    }

    this.logger.log(
      `Reel ${reelId}: dispatched ${batches.length} batch(es) for ${userIds.length} user(s)`,
    );
  }

  private async processReelBatch(job: Job<ReelBatchJobPayload>): Promise<void> {
    const { reelId, businessId, userIds } = job.data;

    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { name: true },
    });

    if (!business) {
      this.logger.warn(`Business ${businessId} not found, skipping reel batch`);
      return;
    }

    // Deduplicate: skip users who already got a reel notification from this business in the last 15 min
    const cooldownMs = 15 * 60 * 1000;
    const since = new Date(Date.now() - cooldownMs);

    const recentlyNotified = await this.prisma.notification.findMany({
      where: {
        userId: { in: userIds },
        type: NotificationType.REEL_FROM_SAVED_BUSINESS,
        data: { path: ['businessId'], equals: businessId },
        createdAt: { gte: since },
      },
      select: { userId: true },
    });

    const recentlyNotifiedSet = new Set(recentlyNotified.map((n) => n.userId));
    const eligibleUserIds = userIds.filter((id) => !recentlyNotifiedSet.has(id));

    if (eligibleUserIds.length === 0) {
      this.logger.log(
        `Reel batch skipped: all ${userIds.length} user(s) already notified for business ${businessId}`,
      );
      return;
    }

    if (recentlyNotifiedSet.size > 0) {
      this.logger.log(
        `Reel batch: skipped ${recentlyNotifiedSet.size} recently notified user(s) for business ${businessId}`,
      );
    }

    const title = `${business.name}`;
    const body = `${business.name} posted a new reel`;
    const pushData = { reelId, businessId };

    for (const userId of eligibleUserIds) {
      try {
        const created = await this.prisma.notification.create({
          data: {
            userId,
            type: NotificationType.REEL_FROM_SAVED_BUSINESS,
            title,
            body,
            data: pushData,
          },
        });

        await this.sendPush(userId, {
          title,
          body,
          type: NotificationType.REEL_FROM_SAVED_BUSINESS,
          data: { ...pushData, notificationId: created.id },
        });
      } catch (error: unknown) {
        this.logger.error(`Failed to notify user ${userId} for reel ${reelId}: ${String(error)}`);
      }
    }

    this.logger.log(`Reel batch completed: ${eligibleUserIds.length} user(s) for reel ${reelId}`);
  }

  private async processNeedCreatedDispatch(job: Job<NeedCreatedDispatchJobPayload>): Promise<void> {
    const { needId, lat, lng, categoryId } = job.data;
    const radiusKm = Number(this.configService.get('NEARBY_NEED_RADIUS_KM', '20'));

    type NearbyBusinessRow = { ownerUserId: string };

    const rows = await this.prisma.$queryRaw<NearbyBusinessRow[]>`
      SELECT b."ownerUserId"
      FROM businesses b
      JOIN locations l ON l."businessId" = b.id
      WHERE b."categoryId" = ${categoryId}
        AND b.status = 'ACTIVE'
        AND (
          6371 * acos(
            LEAST(1.0, GREATEST(-1.0,
              cos(radians(${lat})) * cos(radians(l.lat)) * cos(radians(l.lng) - radians(${lng})) +
              sin(radians(${lat})) * sin(radians(l.lat))
            ))
          )
        ) <= ${radiusKm}
    `;

    // Recorded before the zero-match early return: needs with no match must still be reported.
    // A failure here must not abort the push dispatch — reaching business owners outweighs the
    // admin-panel column, and a BullMQ retry rewrites the same values.
    try {
      const noMatchReason = rows.length === 0 ? await this.resolveNoMatchReason(categoryId) : null;

      await this.prisma.need.update({
        where: { id: needId },
        data: {
          matchedBusinessCount: rows.length,
          matchRadiusKm: radiusKm,
          matchedAt: new Date(),
          noMatchReason,
        },
      });
    } catch (error: unknown) {
      this.logger.error(`Failed to store match result for need ${needId}: ${String(error)}`);
    }

    // Queued, not awaited: the alert has its own retrying mail queue, and a SendGrid outage
    // must not fail this job and re-run the whole push fan-out.
    void this.mailService.sendAdminNewNeedAlert(needId).catch((error: unknown) => {
      this.logger.error(`Failed to queue admin alert for need ${needId}: ${String(error)}`);
    });

    if (rows.length === 0) {
      this.logger.log(`No nearby businesses found for need ${needId}`);

      // Queued the same way as the alert above: the no-match mail is an extra, and a mail
      // failure must not re-run a dispatch that has already done its work.
      void this.mailService.sendAdminNoMatchAlert(needId).catch((error: unknown) => {
        this.logger.error(`Failed to queue no-match alert for need ${needId}: ${String(error)}`);
      });

      return;
    }

    const ownerUserIds = rows.map((r) => r.ownerUserId);
    const batches = chunkArray(ownerUserIds, 100);

    for (let i = 0; i < batches.length; i++) {
      try {
        await this.notificationQueue.add(
          'need-created-batch',
          { needId, ownerUserIds: batches[i] } satisfies NeedCreatedBatchJobPayload,
          {
            jobId: `need-created-${needId}-batch-${i}`,
            attempts: 3,
            backoff: { type: 'exponential', delay: 3000 },
            removeOnComplete: true,
            removeOnFail: 1000,
          },
        );
      } catch (error: unknown) {
        this.logger.error(
          `Failed to create need-created batch job ${i} for need ${needId}: ${String(error)}`,
        );
      }
    }

    this.logger.log(
      `Need ${needId}: dispatched ${batches.length} batch(es) for ${ownerUserIds.length} business owner(s)`,
    );
  }

  /**
   * Narrows down why the radius query came back empty, from the broadest cause to the narrowest:
   * every counter is only reached when the previous one did find businesses, so the first zero
   * is the reason. Runs once per unmatched need, on existing indexes.
   */
  private async resolveNoMatchReason(categoryId: string): Promise<NeedNoMatchReason> {
    const inCategory = await this.prisma.business.count({ where: { categoryId } });
    if (inCategory === 0) {
      return NeedNoMatchReason.NO_BUSINESS_IN_CATEGORY;
    }

    const active = await this.prisma.business.count({
      where: { categoryId, status: BusinessStatus.ACTIVE },
    });
    if (active === 0) {
      return NeedNoMatchReason.NO_ACTIVE_BUSINESS;
    }

    const located = await this.prisma.business.count({
      where: { categoryId, status: BusinessStatus.ACTIVE, location: { isNot: null } },
    });
    if (located === 0) {
      return NeedNoMatchReason.NO_LOCATION;
    }

    return NeedNoMatchReason.OUT_OF_RADIUS;
  }

  private async processNeedCreatedBatch(job: Job<NeedCreatedBatchJobPayload>): Promise<void> {
    const { needId, ownerUserIds } = job.data;
    const template = NOTIFICATION_TEMPLATES[NotificationType.NEED_CREATED_NEARBY];

    for (const userId of ownerUserIds) {
      try {
        const created = await this.prisma.notification.create({
          data: {
            userId,
            type: NotificationType.NEED_CREATED_NEARBY,
            title: template.title,
            body: template.body,
            data: { needId },
          },
        });

        await this.sendPush(userId, {
          title: template.title,
          body: template.body,
          type: NotificationType.NEED_CREATED_NEARBY,
          data: { needId, notificationId: created.id },
        });
      } catch (error: unknown) {
        this.logger.error(
          `Failed to notify business owner ${userId} for need ${needId}: ${String(error)}`,
        );
      }
    }

    this.logger.log(
      `Need created batch completed: ${ownerUserIds.length} business owner(s) for need ${needId}`,
    );
  }

  private async sendPush(
    userId: string,
    payload: {
      title: string;
      body: string;
      type: string;
      data?: Record<string, string>;
    },
  ): Promise<void> {
    const [devices, unreadCount] = await Promise.all([
      this.prisma.device.findMany({ where: { userId } }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);

    if (devices.length === 0) {
      this.logger.warn(`No devices found for user ${userId}`);
      return;
    }

    const iosDevices = devices.filter((d) => d.platform === DevicePlatform.IOS);
    const androidDevices = devices.filter((d) => d.platform === DevicePlatform.ANDROID);

    const notification = { title: payload.title, body: payload.body };
    const pushData: Record<string, string> = {
      type: payload.type,
      ...(payload.data ?? {}),
    };
    const allInvalidTokens: string[] = [];

    // iOS → APNS (direct)
    if (iosDevices.length > 0) {
      if (this.apnsService.isConfigured()) {
        const iosTokens = iosDevices.map((d) => d.token);
        try {
          const result = await this.apnsService.sendMulticast(
            iosTokens,
            notification,
            pushData,
            unreadCount,
          );
          this.logger.log(`APNS: ${result.successCount} success, ${result.failureCount} failed`);
          allInvalidTokens.push(...result.invalidTokens);
        } catch (error: unknown) {
          this.logger.error(`APNS multicast failed for user ${userId}: ${String(error)}`);
        }
      } else {
        this.logger.warn('APNS not configured - skipping iOS push notifications');
      }
    }

    // Android → FCM
    if (androidDevices.length > 0) {
      const allAndroidTokens = androidDevices.map((d) => d.token);

      for (let i = 0; i < allAndroidTokens.length; i += FCM_MAX_TOKENS) {
        const tokens = allAndroidTokens.slice(i, i + FCM_MAX_TOKENS);

        try {
          const response = await this.firebaseService.getMessaging().sendEachForMulticast({
            tokens,
            notification,
            data: pushData,
            android: {
              notification: {
                sound: 'default',
                notificationCount: unreadCount,
              },
            },
          });

          this.logger.log(`FCM: ${response.successCount} success, ${response.failureCount} failed`);

          response.responses.forEach((resp, idx) => {
            if (resp.error) {
              const code = resp.error.code;
              if (
                code === 'messaging/invalid-registration-token' ||
                code === 'messaging/registration-token-not-registered'
              ) {
                allInvalidTokens.push(tokens[idx]);
              } else {
                this.logger.error(`FCM failed for token ${tokens[idx]}: ${resp.error.message}`);
              }
            }
          });
        } catch (error: unknown) {
          this.logger.error(`FCM multicast failed for user ${userId}: ${String(error)}`);
        }
      }
    }

    // Cleanup invalid tokens from both platforms
    if (allInvalidTokens.length > 0) {
      try {
        await this.prisma.device.deleteMany({
          where: { token: { in: allInvalidTokens } },
        });
        this.logger.log(`Removed ${allInvalidTokens.length} invalid device token(s)`);
      } catch (error: unknown) {
        this.logger.error(`Failed to cleanup invalid tokens: ${String(error)}`);
      }
    }
  }

  async onModuleDestroy() {
    await this.worker.close();
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job) {
    this.logger.log(`Job ${job.id} completed`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, err: Error) {
    this.logger.error(`Job ${job.id} failed (attempt ${job.attemptsMade}): ${err.message}`);
  }
}
