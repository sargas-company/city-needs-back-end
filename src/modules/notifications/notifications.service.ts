import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { NeedNotificationStatus, NotificationType, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { BOOKING_REMINDER_CONFIG } from 'src/common/config/booking.config';
import {
  needUnavailable,
  NeedUnavailableReason,
  resolveNeedAvailability,
  toBusinessServiceArea,
} from 'src/modules/needs/need-availability';
import { PrismaService } from 'src/prisma/prisma.service';

import {
  queueBusinessRematch,
  queueMatchCountersRefresh,
  queueServiceMatchPushes,
} from './need-matching.jobs';
import { NeedMatchingService } from './need-matching.service';
import { NOTIFICATION_CREATED_EVENT, type NotificationCreatedPayload } from './notification.events';
import { NOTIFICATION_TEMPLATES } from './notification.templates';

// `import type` on purpose: the processor imports this service at runtime, so a value import
// back would close the cycle.
import type { BusinessRematchOptions } from './need-matching.jobs';
import type { BusinessMatchResult } from './need-matching.service';
import type { NeedCreatedDispatchJobPayload } from './notifications.processor';
import type { NeedAvailability } from 'src/modules/needs/need-availability';

/**
 * How long a request-time rematch waits for the rematch lock before handing the work to the
 * queue. Short on purpose: the lock is only busy for long while every active need is being
 * rematched, and the owner is waiting on the response.
 */
const SYNC_REMATCH_MAX_WAIT_MS = 2_000;

interface SendToUserOptions {
  userId: string;
  type: NotificationType;
  data?: Record<string, string>;
  title?: string;
  body?: string;
}

interface SendNeedCreatedOptions {
  needId: string;
  lat: number;
  lng: number;
  categoryId: string;
  /** Author of the need; their own business is excluded from the dispatch. */
  authorUserId: string;
}

interface SendServiceAreaExpandedOptions {
  businessId: string;
  /** When the change took effect — the same instant its service-area history row carries. */
  changedAt: Date;
}

/**
 * Pulls `needId` out of a stored notification payload. `data` is free-form JSON written by
 * whoever sent the notification, so it is narrowed rather than trusted.
 */
function readNeedId(data: Prisma.JsonValue | null): string | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return null;
  }

  const needId = (data as Record<string, unknown>).needId;

  return typeof needId === 'string' && needId.length > 0 ? needId : null;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    @InjectQueue('notifications')
    private readonly notificationQueue: Queue<Record<string, unknown>>,
    private readonly needMatching: NeedMatchingService,
  ) {}

  /**
   * Announces a freshly created notification to the user's open sockets.
   *
   * Public because `NotificationsProcessor` creates rows of its own (booking reminders, reel
   * and need batches) and has to announce them the same way. Swallows its own failures: the
   * push behind the notification is the delivery path that survives a closed app, and it must
   * never be lost to a broken broadcast.
   */
  emitCreated(payload: NotificationCreatedPayload): void {
    try {
      this.eventEmitter.emit(NOTIFICATION_CREATED_EVENT, payload);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to emit ${NOTIFICATION_CREATED_EVENT} for user ${payload.userId}: ${String(error)}`,
      );
    }
  }

  async listByUser(userId: string, options?: { cursor?: string; limit?: number }) {
    const limit = Math.min(options?.limit ?? 20, 50);
    const cursor = options?.cursor;

    const items = await this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        data: true,
        readAt: true,
        createdAt: true,
      },
    });

    const hasNextPage = items.length > limit;
    const data = hasNextPage ? items.slice(0, limit) : items;
    const nextCursor = hasNextPage ? data[data.length - 1].id : null;

    return { data: await this.attachNeedAvailability(userId, data), nextCursor };
  }

  /**
   * Re-checks each "new need nearby" row against the business as it stands *now*, so a row
   * whose need has since expired, closed, or fallen outside a shrunken service radius renders
   * as spent instead of as a live opportunity.
   *
   * Done here rather than by deleting notifications when a business edits its radius: the push
   * has already landed on the device and cannot be recalled, the delivery telemetry behind it
   * (`need_notification_deliveries`) is a record of what actually happened, and expiry — by far
   * the most common reason a row goes stale — has never had a cleanup job either. One read-time
   * check answers all of it, and reverses by itself when the owner widens the radius back.
   *
   * Costs nothing on a page with no such rows, and two queries on a page that has them.
   */
  private async attachNeedAvailability<
    T extends { type: NotificationType; data: Prisma.JsonValue | null },
  >(userId: string, rows: T[]): Promise<(T & { needAvailability: NeedAvailability | null })[]> {
    const needIdByRow = rows.map((row) =>
      row.type === NotificationType.NEED_CREATED_NEARBY ? readNeedId(row.data) : null,
    );

    const needIds = needIdByRow.filter((id): id is string => id !== null);

    if (needIds.length === 0) {
      return rows.map((row) => ({ ...row, needAvailability: null }));
    }

    const business = await this.prisma.business.findUnique({
      where: { ownerUserId: userId },
      select: {
        id: true,
        categoriesChangedAt: true,
        serviceAreaType: true,
        serviceRadiusKm: true,
        location: { select: { lat: true, lng: true } },
      },
    });

    // Only a business can be inside or outside a service area. Without one there is no verdict
    // to give, so the rows stay unannotated rather than being guessed at.
    if (!business) {
      return rows.map((row) => ({ ...row, needAvailability: null }));
    }

    const resolved = await resolveNeedAvailability(
      this.prisma,
      toBusinessServiceArea(business),
      needIds,
    );

    return rows.map((row, index) => {
      const needId = needIdByRow[index];

      if (needId === null) {
        return { ...row, needAvailability: null };
      }

      // A need missing from the map no longer exists — the notification outlived its subject.
      return {
        ...row,
        needAvailability:
          resolved.get(needId)?.availability ?? needUnavailable(NeedUnavailableReason.GONE),
      };
    });
  }

  async markAsRead(userId: string, notificationId: string): Promise<boolean> {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
    });

    if (!notification) {
      return false;
    }

    await this.prisma.notification.update({
      where: { id: notificationId },
      data: { readAt: new Date() },
    });

    return true;
  }

  /**
   * Records that the device actually received the push behind a notification.
   *
   * The delivery row is found by `notificationId`, which only the send path writes — so a
   * confirmation that races ahead of the `SENT` write simply finds nothing and is dropped,
   * and the send path is left free to record its own outcome. Notifications with no delivery
   * row (bookings, reels) are a no-op: the app must not know which pushes are tracked.
   */
  async confirmDelivered(userId: string, notificationId: string): Promise<boolean> {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
      select: { id: true },
    });

    if (!notification) {
      return false;
    }

    // Guarded by the current status: the ladder only moves forward, so a push already
    // confirmed as opened is not walked back by a late delivery callback.
    await this.prisma.needNotificationDelivery.updateMany({
      where: { notificationId, status: NeedNotificationStatus.SENT },
      data: { status: NeedNotificationStatus.DELIVERED, deliveredAt: new Date() },
    });

    return true;
  }

  /**
   * Records a tap on the push. Also marks the notification read, replacing the separate
   * `markAsRead` call the app used to fire from the same branch.
   */
  async confirmOpened(userId: string, notificationId: string): Promise<boolean> {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
      select: { id: true, readAt: true },
    });

    if (!notification) {
      return false;
    }

    const now = new Date();

    if (!notification.readAt) {
      await this.prisma.notification.update({
        where: { id: notificationId },
        data: { readAt: now },
      });
    }

    await this.prisma.needNotificationDelivery.updateMany({
      where: {
        notificationId,
        status: { in: [NeedNotificationStatus.SENT, NeedNotificationStatus.DELIVERED] },
      },
      data: { status: NeedNotificationStatus.OPENED, openedAt: now },
    });

    return true;
  }

  async getUnreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({
      where: { userId, readAt: null },
    });
  }

  async markAllAsRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  /**
   * Deletes a single notification. The `userId` in `where` is the ownership check: another
   * user's row is simply not matched, so no pre-read is needed and the answer is the same
   * `count: 0` as for an id that no longer exists.
   */
  async deleteOne(userId: string, notificationId: string): Promise<boolean> {
    const { count } = await this.prisma.notification.deleteMany({
      where: { id: notificationId, userId },
    });

    return count > 0;
  }

  /** Clears the whole notification history of one user. Returns how many rows went. */
  async deleteAll(userId: string): Promise<number> {
    const { count } = await this.prisma.notification.deleteMany({
      where: { userId },
    });

    return count;
  }

  async sendToUser(options: SendToUserOptions): Promise<void> {
    const { userId, type, data } = options;

    const template = NOTIFICATION_TEMPLATES[type];
    if (!template) {
      this.logger.error(`No template found for notification type: ${type}`);
      return;
    }

    const title = options.title ?? template.title;
    const body = options.body ?? template.body;

    try {
      const created = await this.prisma.notification.create({
        data: { userId, type, title, body, data },
      });

      this.emitCreated({ userId, notificationId: created.id, type });

      await this.notificationQueue.add(
        'send-push',
        {
          userId,
          type,
          title,
          body,
          data: { ...data, notificationId: created.id },
        },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 3000 },
          removeOnComplete: true,
          removeOnFail: 1000,
        },
      );

      this.logger.log(`Push job queued for user ${userId} (type: ${type})`);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to send notification to user ${userId} (type: ${type}): ${String(error)}`,
      );
    }
  }

  async scheduleBookingReminders(booking: {
    id: string;
    userId: string;
    startAt: Date;
  }): Promise<void> {
    const now = Date.now();

    for (const reminder of BOOKING_REMINDER_CONFIG) {
      const targetTime = booking.startAt.getTime() - reminder.offsetMs;
      const delay = targetTime - now;

      if (delay <= 0) {
        this.logger.log(
          `Skipping reminder ${reminder.key} for booking ${booking.id} (already past)`,
        );
        continue;
      }

      try {
        await this.notificationQueue.add(
          'booking-reminder',
          {
            bookingId: booking.id,
            reminderKey: reminder.key,
          },
          {
            jobId: `booking-reminder-${booking.id}-${reminder.key}`,
            delay,
            attempts: 3,
            backoff: { type: 'exponential', delay: 3000 },
            removeOnComplete: true,
            removeOnFail: 1000,
          },
        );

        this.logger.log(
          `Scheduled reminder ${reminder.key} for booking ${booking.id} (delay: ${Math.round(delay / 60000)}min)`,
        );
      } catch (error: unknown) {
        this.logger.error(
          `Failed to schedule reminder ${reminder.key} for booking ${booking.id}: ${String(error)}`,
        );
      }
    }
  }

  async cancelBookingReminders(bookingId: string): Promise<void> {
    for (const reminder of BOOKING_REMINDER_CONFIG) {
      const jobId = `booking-reminder-${bookingId}-${reminder.key}`;
      try {
        const job = await this.notificationQueue.getJob(jobId);
        if (job) {
          await job.remove();
          this.logger.log(`Removed reminder job ${jobId}`);
        }
      } catch (error: unknown) {
        this.logger.error(`Failed to remove reminder job ${jobId}: ${String(error)}`);
      }
    }
  }

  async sendNeedCreatedNotification(options: SendNeedCreatedOptions): Promise<void> {
    const { needId, lat, lng, categoryId, authorUserId } = options;

    try {
      await this.notificationQueue.add(
        'need-created-dispatch',
        { needId, lat, lng, categoryId, authorUserId } satisfies NeedCreatedDispatchJobPayload,
        {
          jobId: `need-created-dispatch-${needId}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 3000 },
          removeOnComplete: true,
          removeOnFail: 1000,
        },
      );

      this.logger.log(`Need created dispatch queued for need ${needId}`);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to queue need created dispatch for need ${needId}: ${String(error)}`,
      );
    }
  }

  /**
   * Queues the backfill that tells a business about the needs its widening brought into reach.
   *
   * Runs with no delay, exactly like the need-created dispatch. An earlier version debounced it
   * by a minute to collapse repeated saves; what that actually produced was a business widening
   * its radius and hearing nothing, then a minute later a burst of pushes landing next to some
   * unrelated event. The wait bought nothing worth that: repeated saves cost an extra query
   * each, and they cannot produce a duplicate push, because the backfill skips every need this
   * business already has a delivery row for.
   *
   * Errors are swallowed on purpose, like the need-created dispatch above: a Redis hiccup must
   * not fail the profile update that has already been written.
   */
  async sendServiceAreaExpandedNotification(
    options: SendServiceAreaExpandedOptions,
  ): Promise<void> {
    const { businessId, changedAt } = options;

    try {
      await this.notificationQueue.add(
        'service-area-expanded-dispatch',
        { businessId, changedAt: changedAt.toISOString() },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 3000 },
          removeOnComplete: true,
          removeOnFail: 1000,
        },
      );

      this.logger.log(`Service area backfill queued for business ${businessId}`);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to queue service area backfill for business ${businessId}: ${String(error)}`,
      );
    }
  }

  /**
   * Queues a rematch of the needs this business matches — for changes to what it offers or
   * whether it can match at all: it became ACTIVE, its services or its name changed. Call after
   * the change is committed. Swallows its own errors, like the dispatches above.
   *
   * `notifyNewMatches`: push about the needs it newly matches — for a change to its services,
   * name or categories. Not for activation, where they only appear in the feed. See
   * `BusinessRematchOptions`.
   */
  async queueBusinessRematch(businessId: string, options: BusinessRematchOptions): Promise<void> {
    await queueBusinessRematch(this.notificationQueue, businessId, options, this.logger);
  }

  /**
   * Rematches the business inside the request, for a change its owner is looking at: the
   * marketplace feed reads the match rows, so once this returns, a refetch of the feed shows
   * what the change brought in or took away. Same `notifyNewMatches` as `queueBusinessRematch`.
   *
   * Each step leaves the queue whatever it could not finish itself:
   * - the matching fails or the lock stays busy — nothing was committed, pushes included, so the
   *   whole rematch is queued as before and the feed catches up when it runs;
   * - the pushes it reserved are queued right after the commit, never sent from the request;
   * - the counter refresh fails — only that is queued. Queueing the rematch would not help: the
   *   matches are committed, so it would find nothing changed and refresh nothing.
   *
   * Never throws, like the queueing it replaces: the change itself is already saved.
   */
  async rematchBusinessNow(businessId: string, options: BusinessRematchOptions): Promise<void> {
    let result: BusinessMatchResult | null;

    try {
      result = await this.needMatching.matchBusiness(businessId, options, {
        maxWait: SYNC_REMATCH_MAX_WAIT_MS,
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Rematch of business ${businessId} failed in the request, queueing it: ${String(error)}`,
      );
      await queueBusinessRematch(this.notificationQueue, businessId, options, this.logger);
      return;
    }

    if (!result) {
      return;
    }

    if (result.needIdsToNotify.length > 0) {
      await queueServiceMatchPushes(
        this.notificationQueue,
        {
          businessId: result.businessId,
          ownerUserId: result.ownerUserId,
          needIds: result.needIdsToNotify,
        },
        this.logger,
      );
    }

    const refreshed = await this.needMatching.refreshMatchCounters(result.changedNeedIds, {
      strict: true,
    });

    if (!refreshed) {
      await queueMatchCountersRefresh(this.notificationQueue, result.changedNeedIds, this.logger);
    }
  }

  async scheduleReelNotification(reel: { id: string; businessId: string }): Promise<void> {
    const jobId = `reel-notification-dispatch-${reel.id}`;

    try {
      await this.notificationQueue.add(
        'reel-notification-dispatch',
        {
          reelId: reel.id,
          businessId: reel.businessId,
        },
        {
          jobId,
          attempts: 3,
          backoff: { type: 'exponential', delay: 3000 },
          removeOnComplete: true,
          removeOnFail: 1000,
        },
      );

      this.logger.log(`Reel notification dispatch scheduled for reel ${reel.id}`);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to schedule reel notification for reel ${reel.id}: ${String(error)}`,
      );
    }
  }
}
