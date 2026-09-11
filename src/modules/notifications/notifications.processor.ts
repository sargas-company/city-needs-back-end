import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import {
  BookingStatus,
  BusinessStatus,
  DevicePlatform,
  NeedNoMatchReason,
  NeedNotificationFailure,
  NeedNotificationStatus,
  NeedStatus,
  NotificationType,
  Prisma,
  ServiceAreaType,
} from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { ApnsService } from 'src/apns/apns.service';
import { withinServiceAreaSql } from 'src/common/sql/geo-distance.sql';
import { chunkArray } from 'src/common/utils/array.util';
import { FirebaseService } from 'src/firebase/firebase.service';
import { PrismaService } from 'src/prisma/prisma.service';

import { NOTIFICATION_TEMPLATES } from './notification.templates';
import { NotificationsService } from './notifications.service';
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

/**
 * One matched business and the owner who receives the push on its behalf.
 * The business travels with the owner because the delivery row is keyed by it.
 */
export interface NeedNotificationRecipient {
  ownerUserId: string;
  businessId: string;
}

export interface NeedCreatedBatchJobPayload {
  needId: string;
  recipients: NeedNotificationRecipient[];
}

/**
 * What one `sendPush` call achieved, for callers that record delivery telemetry.
 * `ok` means at least one device on any platform was accepted by APNS or FCM;
 * anything else carries the reason the owner was not reached.
 */
export type PushOutcome =
  | { ok: true; sentDeviceCount: number }
  | { ok: false; reason: NeedNotificationFailure; detail?: string };

/** One rejected device, already classified, collected while fanning out to both platforms. */
type PushFailure = { reason: NeedNotificationFailure; detail?: string };

@Processor('notifications', {
  concurrency: 5,
})
export class NotificationsProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly firebaseService: FirebaseService,
    private readonly apnsService: ApnsService,
    private readonly mailService: MailService,
    // Only for `emitCreated`: rows this processor writes itself have to reach the user's
    // open sockets exactly like the ones `sendToUser` writes.
    private readonly notificationsService: NotificationsService,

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
      this.notificationsService.emitCreated({
        userId: booking.userId,
        notificationId,
        type: NotificationType.BOOKING_REMINDER,
      });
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

        this.notificationsService.emitCreated({
          userId,
          notificationId: created.id,
          type: NotificationType.REEL_FROM_SAVED_BUSINESS,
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

    // One row per business: `Business.ownerUserId` and `Location.businessId` are both unique,
    // so the join cannot fan a business out into several rows.
    //
    // `maxRadiusKm` is the widest radius among the businesses this pass reached -- the same
    // value on every row, hence the window function rather than a second query. REMOTE
    // businesses are filtered out of it: their stored radius plays no part in matching, so
    // letting it into a "how far did we reach" number would be a lie. All-REMOTE matches leave
    // it NULL, which is the honest answer.
    type NearbyBusinessRow = {
      businessId: string;
      ownerUserId: string;
      maxRadiusKm: number | null;
    };

    const rows = await this.prisma.$queryRaw<NearbyBusinessRow[]>`
      SELECT b.id AS "businessId", b."ownerUserId",
             MAX(b."serviceRadiusKm") FILTER (WHERE b."serviceAreaType" <> 'REMOTE') OVER ()
               AS "maxRadiusKm"
      FROM businesses b
      JOIN locations l ON l."businessId" = b.id
      WHERE b."categoryId" = ${categoryId}
        AND b.status = 'ACTIVE'
        AND ${withinServiceAreaSql(
          { lat: Prisma.raw('l.lat'), lng: Prisma.raw('l.lng') },
          { lat: Prisma.sql`${lat}`, lng: Prisma.sql`${lng}` },
          {
            type: Prisma.raw('b."serviceAreaType"'),
            radiusKm: Prisma.raw('b."serviceRadiusKm"'),
          },
        )}
    `;

    // Recorded before the zero-match early return: needs with no match must still be reported.
    // A failure here must not abort the push dispatch — reaching business owners outweighs the
    // admin-panel column, and a BullMQ retry rewrites the same values.
    try {
      const noMatchReason = rows.length === 0 ? await this.resolveNoMatchReason(categoryId) : null;

      // Not "the radius we searched" anymore -- there is no single one. This is the widest
      // service area that could have reached this need: among the matched businesses when there
      // are any, otherwise across every active business of the category, which is the form the
      // no-match admin alert reports it in.
      const matchRadiusKm =
        rows.length > 0
          ? (rows[0]?.maxRadiusKm ?? null)
          : await this.resolveWidestServiceRadiusKm(categoryId);

      await this.prisma.need.update({
        where: { id: needId },
        data: {
          matchedBusinessCount: rows.length,
          matchRadiusKm,
          matchedAt: new Date(),
          noMatchReason,
          // Zero matches leave the need OPEN on purpose: nobody was reached, so it keeps
          // waiting until `expiresAt`. No status guard is needed here — this job runs seconds
          // after creation, when the need is still OPEN, and a BullMQ retry rewrites the same
          // value.
          ...(rows.length > 0 && { status: NeedStatus.MATCHED }),
        },
      });
    } catch (error: unknown) {
      this.logger.error(`Failed to store match result for need ${needId}: ${String(error)}`);
    }

    const recipients: NeedNotificationRecipient[] = rows.map((r) => ({
      ownerUserId: r.ownerUserId,
      businessId: r.businessId,
    }));

    // Every matched business gets its row before any batch job can run, so the batch only ever
    // moves an existing row forward. `skipDuplicates` keeps a BullMQ retry from re-seeding rows
    // whose outcome is already recorded, and a failure here must not abort the dispatch: reaching
    // business owners outweighs the telemetry, exactly as for the match result above.
    if (recipients.length > 0) {
      try {
        await this.prisma.needNotificationDelivery.createMany({
          data: recipients.map((recipient) => ({ needId, businessId: recipient.businessId })),
          skipDuplicates: true,
        });
      } catch (error: unknown) {
        this.logger.error(
          `Failed to seed notification deliveries for need ${needId}: ${String(error)}`,
        );
      }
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

    const batches = chunkArray(recipients, 100);

    for (let i = 0; i < batches.length; i++) {
      try {
        await this.notificationQueue.add(
          'need-created-batch',
          { needId, recipients: batches[i] } satisfies NeedCreatedBatchJobPayload,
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
      `Need ${needId}: dispatched ${batches.length} batch(es) for ${recipients.length} business owner(s)`,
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

  /**
   * Widest radius offered by any active business of the category, or `null` when there is none.
   *
   * Only reached on a zero-match dispatch, where the matching query returned no row to read the
   * window aggregate off.
   */
  private async resolveWidestServiceRadiusKm(categoryId: string): Promise<number | null> {
    // REMOTE excluded for the same reason as in the window aggregate above.
    const { _max } = await this.prisma.business.aggregate({
      where: {
        categoryId,
        status: BusinessStatus.ACTIVE,
        serviceAreaType: { not: ServiceAreaType.REMOTE },
      },
      _max: { serviceRadiusKm: true },
    });

    return _max.serviceRadiusKm;
  }

  private async processNeedCreatedBatch(job: Job<NeedCreatedBatchJobPayload>): Promise<void> {
    const { needId, recipients } = job.data;
    const template = NOTIFICATION_TEMPLATES[NotificationType.NEED_CREATED_NEARBY];

    for (const { ownerUserId: userId, businessId } of recipients) {
      let notificationId: string;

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
        notificationId = created.id;
        this.notificationsService.emitCreated({
          userId,
          notificationId,
          type: NotificationType.NEED_CREATED_NEARBY,
        });
      } catch (error: unknown) {
        this.logger.error(
          `Failed to notify business owner ${userId} for need ${needId}: ${String(error)}`,
        );
        await this.recordDeliveryOutcome(needId, businessId, {
          status: NeedNotificationStatus.FAILED,
          failureReason: NeedNotificationFailure.INTERNAL_ERROR,
          failureDetail: String(error),
        });
        continue;
      }

      let outcome: PushOutcome;
      try {
        outcome = await this.sendPush(userId, {
          title: template.title,
          body: template.body,
          type: NotificationType.NEED_CREATED_NEARBY,
          data: { needId, notificationId },
        });
      } catch (error: unknown) {
        // `sendPush` swallows provider errors itself, so anything thrown here is on our side
        // (the device or unread-count query), not a verdict from APNS or FCM.
        this.logger.error(
          `Failed to notify business owner ${userId} for need ${needId}: ${String(error)}`,
        );
        outcome = {
          ok: false,
          reason: NeedNotificationFailure.INTERNAL_ERROR,
          detail: String(error),
        };
      }

      await this.recordDeliveryOutcome(
        needId,
        businessId,
        outcome.ok
          ? { status: NeedNotificationStatus.SENT, sentAt: new Date(), notificationId }
          : {
              status: NeedNotificationStatus.FAILED,
              failureReason: outcome.reason,
              failureDetail: outcome.detail,
              notificationId,
            },
      );
    }

    this.logger.log(
      `Need created batch completed: ${recipients.length} business owner(s) for need ${needId}`,
    );
  }

  /**
   * Moves one delivery row off `ATTEMPTED` to the outcome the send produced.
   *
   * Guarded by the current status so a BullMQ retry cannot walk a row backwards: a push already
   * confirmed as delivered or opened by the device keeps that status. Telemetry is the lesser
   * duty here — a write that fails is logged and the fan-out carries on.
   */
  private async recordDeliveryOutcome(
    needId: string,
    businessId: string,
    data: Prisma.NeedNotificationDeliveryUncheckedUpdateManyInput,
  ): Promise<void> {
    try {
      await this.prisma.needNotificationDelivery.updateMany({
        where: { needId, businessId, status: NeedNotificationStatus.ATTEMPTED },
        data,
      });
    } catch (error: unknown) {
      this.logger.error(
        `Failed to record notification delivery for need ${needId}, business ${businessId}: ${String(error)}`,
      );
    }
  }

  /**
   * Fans a push out to every device of a user and reports what came of it.
   *
   * Callers that only need the side effect ignore the return value; the need-created
   * dispatch uses it to record why a business owner was, or was not, reached.
   * Invalid tokens are still cleaned up here, in the same order as before.
   */
  private async sendPush(
    userId: string,
    payload: {
      title: string;
      body: string;
      type: string;
      data?: Record<string, string>;
    },
  ): Promise<PushOutcome> {
    const [devices, unreadCount] = await Promise.all([
      this.prisma.device.findMany({ where: { userId } }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);

    if (devices.length === 0) {
      this.logger.warn(`No devices found for user ${userId}`);
      return { ok: false, reason: NeedNotificationFailure.NO_DEVICE };
    }

    const iosDevices = devices.filter((d) => d.platform === DevicePlatform.IOS);
    const androidDevices = devices.filter((d) => d.platform === DevicePlatform.ANDROID);

    const notification = { title: payload.title, body: payload.body };
    const pushData: Record<string, string> = {
      type: payload.type,
      ...(payload.data ?? {}),
    };
    const allInvalidTokens: string[] = [];
    const failures: PushFailure[] = [];
    let sentDeviceCount = 0;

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
          sentDeviceCount += result.successCount;

          const invalidTokenSet = new Set(result.invalidTokens);
          for (const sendResult of result.results) {
            if (sendResult.success) continue;

            if (invalidTokenSet.has(sendResult.token)) {
              failures.push({
                reason: NeedNotificationFailure.INVALID_TOKEN,
                detail: sendResult.error,
              });
            } else if (sendResult.statusCode === undefined) {
              // No HTTP status means we never got an answer: timeout or a dead connection,
              // not a verdict from Apple about this message.
              failures.push({
                reason: NeedNotificationFailure.PROVIDER_UNAVAILABLE,
                detail: sendResult.error,
              });
            } else {
              failures.push({
                reason: NeedNotificationFailure.PROVIDER_REJECTED,
                detail: sendResult.error,
              });
            }
          }
        } catch (error: unknown) {
          this.logger.error(`APNS multicast failed for user ${userId}: ${String(error)}`);
          failures.push({
            reason: NeedNotificationFailure.PROVIDER_UNAVAILABLE,
            detail: String(error),
          });
        }
      } else {
        this.logger.warn('APNS not configured - skipping iOS push notifications');
        failures.push({
          reason: NeedNotificationFailure.PROVIDER_UNAVAILABLE,
          detail: 'APNS is not configured',
        });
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
          sentDeviceCount += response.successCount;

          response.responses.forEach((resp, idx) => {
            if (resp.error) {
              const code = resp.error.code;
              if (
                code === 'messaging/invalid-registration-token' ||
                code === 'messaging/registration-token-not-registered'
              ) {
                allInvalidTokens.push(tokens[idx]);
                failures.push({
                  reason: NeedNotificationFailure.INVALID_TOKEN,
                  detail: code,
                });
              } else {
                this.logger.error(`FCM failed for token ${tokens[idx]}: ${resp.error.message}`);
                failures.push({
                  reason: NeedNotificationFailure.PROVIDER_REJECTED,
                  detail: `${code}: ${resp.error.message}`,
                });
              }
            }
          });
        } catch (error: unknown) {
          this.logger.error(`FCM multicast failed for user ${userId}: ${String(error)}`);
          failures.push({
            reason: NeedNotificationFailure.PROVIDER_UNAVAILABLE,
            detail: String(error),
          });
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

    if (sentDeviceCount > 0) {
      return { ok: true, sentDeviceCount };
    }

    return { ok: false, ...this.summarizePushFailures(failures) };
  }

  /**
   * Boils per-device rejections down to the one reason worth showing.
   *
   * Order matters: dead tokens only explain the failure when every device was dead, and a
   * provider outage outranks a per-message rejection because it is the transient one — a
   * rejection is about this push, an outage is about all of them.
   */
  private summarizePushFailures(failures: PushFailure[]): PushFailure {
    if (failures.length === 0) {
      // Devices existed, yet no platform branch produced a verdict — treat as an outage
      // rather than claiming the push was rejected.
      return {
        reason: NeedNotificationFailure.PROVIDER_UNAVAILABLE,
        detail: 'No push provider handled the message',
      };
    }

    if (failures.every((f) => f.reason === NeedNotificationFailure.INVALID_TOKEN)) {
      return failures[0];
    }

    return (
      failures.find((f) => f.reason === NeedNotificationFailure.PROVIDER_UNAVAILABLE) ??
      failures.find((f) => f.reason === NeedNotificationFailure.PROVIDER_REJECTED) ??
      failures[0]
    );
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
