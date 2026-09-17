import { getQueueToken } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { NeedStatus, NotificationType, ServiceAreaType } from '@prisma/client';

import { NeedUnavailableReason } from '../../src/modules/needs/need-availability';
import { NeedMatchingService } from '../../src/modules/notifications/need-matching.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const USER_ID = 'user-1';
const NEED_ID = 'need-1';
const BUSINESS_ID = 'business-1';

const businessRow = {
  id: BUSINESS_ID,
  serviceAreaType: ServiceAreaType.RADIUS,
  serviceRadiusKm: 20,
  location: { lat: 51.5074, lng: -0.1278 },
};

const makeNotification = (overrides: Record<string, unknown> = {}) => ({
  id: 'notif-1',
  type: NotificationType.NEED_CREATED_NEARBY,
  title: 'New need in your area',
  body: 'Someone nearby needs a service in your category',
  data: { needId: NEED_ID },
  readAt: null,
  createdAt: new Date('2026-09-11T10:00:00.000Z'),
  ...overrides,
});

// Far future so the availability check never trips on the clock unless a test asks it to.
const makeAvailabilityRow = (overrides: Record<string, unknown> = {}) => ({
  id: NEED_ID,
  status: NeedStatus.OPEN,
  expiresAt: new Date('2099-01-01T00:00:00.000Z'),
  withinServiceArea: true,
  offersService: true,
  hasOffer: false,
  wasNotified: true,
  wasViewed: false,
  ...overrides,
});

describe('NotificationsService.listByUser — need availability', () => {
  let service: NotificationsService;
  let prisma: {
    notification: { findMany: jest.Mock };
    business: { findUnique: jest.Mock };
    $queryRaw: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      notification: { findMany: jest.fn() },
      business: { findUnique: jest.fn().mockResolvedValue(businessRow) },
      $queryRaw: jest.fn().mockResolvedValue([makeAvailabilityRow()]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prisma },
        { provide: getQueueToken('notifications'), useValue: { add: jest.fn() } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: NeedMatchingService, useValue: {} },
      ],
    }).compile();

    service = module.get<NotificationsService>(NotificationsService);
  });

  it('marks a still-matching need as available', async () => {
    prisma.notification.findMany.mockResolvedValue([makeNotification()]);

    const { data } = await service.listByUser(USER_ID);

    expect(data[0].needAvailability).toEqual({
      isAvailable: true,
      reason: null,
      message: null,
    });
  });

  it('marks a need that fell outside a shrunken radius as unavailable, with a message', async () => {
    prisma.notification.findMany.mockResolvedValue([makeNotification()]);
    prisma.$queryRaw.mockResolvedValue([makeAvailabilityRow({ withinServiceArea: false })]);

    const { data } = await service.listByUser(USER_ID);

    expect(data[0].needAvailability).toMatchObject({
      isAvailable: false,
      reason: NeedUnavailableReason.OUT_OF_SERVICE_AREA,
    });
    // The copy names both possible causes on purpose — see NEED_OUT_OF_REACH_MESSAGE.
    expect(data[0].needAvailability?.message).toMatch(/expired/i);
    expect(data[0].needAvailability?.message).toMatch(/service area/i);
  });

  it('keeps the notification row itself intact', async () => {
    prisma.notification.findMany.mockResolvedValue([makeNotification()]);
    prisma.$queryRaw.mockResolvedValue([makeAvailabilityRow({ withinServiceArea: false })]);

    const { data } = await service.listByUser(USER_ID);

    expect(data[0]).toMatchObject({ id: 'notif-1', title: 'New need in your area' });
  });

  it('reports a deleted need as GONE rather than leaving the row unmarked', async () => {
    prisma.notification.findMany.mockResolvedValue([makeNotification()]);
    prisma.$queryRaw.mockResolvedValue([]);

    const { data } = await service.listByUser(USER_ID);

    expect(data[0].needAvailability).toMatchObject({
      isAvailable: false,
      reason: NeedUnavailableReason.GONE,
    });
  });

  // ── Rows the check does not apply to ──────────────────────────────────────

  it('leaves other notification types unannotated and skips the queries entirely', async () => {
    prisma.notification.findMany.mockResolvedValue([
      makeNotification({ type: NotificationType.OFFER_ACCEPTED, data: null }),
    ]);

    const { data } = await service.listByUser(USER_ID);

    expect(data[0].needAvailability).toBeNull();
    expect(prisma.business.findUnique).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('leaves the row unannotated when the payload carries no needId', async () => {
    prisma.notification.findMany.mockResolvedValue([makeNotification({ data: { foo: 'bar' } })]);

    const { data } = await service.listByUser(USER_ID);

    expect(data[0].needAvailability).toBeNull();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('leaves rows unannotated when the user has no business to measure against', async () => {
    prisma.notification.findMany.mockResolvedValue([makeNotification()]);
    prisma.business.findUnique.mockResolvedValue(null);

    const { data } = await service.listByUser(USER_ID);

    expect(data[0].needAvailability).toBeNull();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('annotates only the need rows on a mixed page, in one pass', async () => {
    prisma.notification.findMany.mockResolvedValue([
      makeNotification({ id: 'notif-1' }),
      makeNotification({ id: 'notif-2', type: NotificationType.CHAT_MESSAGE, data: null }),
      makeNotification({ id: 'notif-3' }),
    ]);

    const { data } = await service.listByUser(USER_ID);

    expect(data.map((row) => row.needAvailability?.isAvailable ?? null)).toEqual([
      true,
      null,
      true,
    ]);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  // ── Pagination is untouched ───────────────────────────────────────────────

  it('still trims the extra row and returns its predecessor as the cursor', async () => {
    prisma.notification.findMany.mockResolvedValue(
      Array.from({ length: 3 }, (_, i) => makeNotification({ id: `notif-${i + 1}` })),
    );

    const { data, nextCursor } = await service.listByUser(USER_ID, { limit: 2 });

    expect(data).toHaveLength(2);
    expect(nextCursor).toBe('notif-2');
  });
});
