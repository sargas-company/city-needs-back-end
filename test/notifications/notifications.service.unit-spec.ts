import { getQueueToken } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { NeedNotificationStatus } from '@prisma/client';

import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

describe('NotificationsService delivery confirmations', () => {
  let service: NotificationsService;
  let prisma: {
    notification: { findFirst: jest.Mock; update: jest.Mock };
    needNotificationDelivery: { updateMany: jest.Mock };
  };

  beforeEach(async () => {
    prisma = {
      notification: { findFirst: jest.fn(), update: jest.fn() },
      needNotificationDelivery: { updateMany: jest.fn() },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prisma },
        { provide: getQueueToken('notifications'), useValue: { add: jest.fn() } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
      ],
    }).compile();

    service = module.get<NotificationsService>(NotificationsService);
  });

  // ── Ownership ─────────────────────────────────────────────

  it('should not touch anything when the notification belongs to someone else', async () => {
    prisma.notification.findFirst.mockResolvedValue(null);

    await expect(service.confirmDelivered('user-1', 'notif-1')).resolves.toBe(false);
    await expect(service.confirmOpened('user-1', 'notif-1')).resolves.toBe(false);

    expect(prisma.needNotificationDelivery.updateMany).not.toHaveBeenCalled();
    expect(prisma.notification.update).not.toHaveBeenCalled();
  });

  // ── Delivered ─────────────────────────────────────────────

  it('should move a sent delivery to DELIVERED', async () => {
    prisma.notification.findFirst.mockResolvedValue({ id: 'notif-1' });
    prisma.needNotificationDelivery.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.confirmDelivered('user-1', 'notif-1')).resolves.toBe(true);

    expect(prisma.needNotificationDelivery.updateMany).toHaveBeenCalledWith({
      where: { notificationId: 'notif-1', status: NeedNotificationStatus.SENT },
      data: {
        status: NeedNotificationStatus.DELIVERED,
        deliveredAt: expect.any(Date),
      },
    });
  });

  it('should answer 200-worthy true for a notification with no delivery row', async () => {
    prisma.notification.findFirst.mockResolvedValue({ id: 'booking-notif' });
    prisma.needNotificationDelivery.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.confirmDelivered('user-1', 'booking-notif')).resolves.toBe(true);
  });

  // ── Opened ────────────────────────────────────────────────

  it('should mark unread notification as read and move the delivery to OPENED', async () => {
    prisma.notification.findFirst.mockResolvedValue({ id: 'notif-1', readAt: null });
    prisma.needNotificationDelivery.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.confirmOpened('user-1', 'notif-1')).resolves.toBe(true);

    expect(prisma.notification.update).toHaveBeenCalledWith({
      where: { id: 'notif-1' },
      data: { readAt: expect.any(Date) },
    });
    expect(prisma.needNotificationDelivery.updateMany).toHaveBeenCalledWith({
      where: {
        notificationId: 'notif-1',
        status: {
          in: [NeedNotificationStatus.SENT, NeedNotificationStatus.DELIVERED],
        },
      },
      data: { status: NeedNotificationStatus.OPENED, openedAt: expect.any(Date) },
    });
  });

  it('should keep the original readAt when the notification was already read', async () => {
    prisma.notification.findFirst.mockResolvedValue({
      id: 'notif-1',
      readAt: new Date('2026-08-01T10:00:00Z'),
    });
    prisma.needNotificationDelivery.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.confirmOpened('user-1', 'notif-1')).resolves.toBe(true);

    expect(prisma.notification.update).not.toHaveBeenCalled();
  });
});
