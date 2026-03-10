import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from 'src/prisma/prisma.service';

import { NOTIFICATION_TEMPLATES } from './notification.templates';
import { NotificationJobPayload } from './notifications.processor';

interface SendToUserOptions {
  userId: string;
  type: NotificationType;
  data?: Record<string, string>;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('notifications') private readonly notificationQueue: Queue<NotificationJobPayload>,
  ) {}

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

  async sendToUser(options: SendToUserOptions): Promise<void> {
    const { userId, type, data } = options;

    const template = NOTIFICATION_TEMPLATES[type];
    if (!template) {
      this.logger.error(`No template found for notification type: ${type}`);
      return;
    }

    const { title, body } = template;

    try {
      await this.prisma.notification.create({
        data: { userId, type, title, body, data },
      });

      await this.notificationQueue.add(
        'send-push',
        {
          userId,
          type,
          title,
          body,
          data,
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
}
