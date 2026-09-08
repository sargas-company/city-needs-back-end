import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { NeedNotificationStatus, NotificationType } from '@prisma/client';
import { Queue } from 'bullmq';
import { BOOKING_REMINDER_CONFIG } from 'src/common/config/booking.config';
import { PrismaService } from 'src/prisma/prisma.service';

import { NOTIFICATION_CREATED_EVENT, type NotificationCreatedPayload } from './notification.events';
import { NOTIFICATION_TEMPLATES } from './notification.templates';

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
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    @InjectQueue('notifications')
    private readonly notificationQueue: Queue<Record<string, unknown>>,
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

    return { data, nextCursor };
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
    const { needId, lat, lng, categoryId } = options;

    try {
      await this.notificationQueue.add(
        'need-created-dispatch',
        { needId, lat, lng, categoryId },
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
