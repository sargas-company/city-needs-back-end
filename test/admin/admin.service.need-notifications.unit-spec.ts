import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  NeedNotificationFailure,
  NeedNotificationStatus,
  NeedStatus,
  NeedUrgency,
} from '@prisma/client';

import { AdminService } from '../../src/modules/admin/admin.service';
import { AdminNeedNotificationCursor } from '../../src/modules/admin/cursor/admin-cursor.types';
import { LaunchProgramService } from '../../src/modules/launch-program/launch-program.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

const CREATED_AT = new Date('2026-08-20T09:00:00.000Z');
const SENT_AT = new Date('2026-08-20T09:00:01.000Z');

/** A need row shaped like `ADMIN_NEED_LIST_SELECT` plus the card-only fields. */
const makeNeed = (overrides: Record<string, unknown> = {}) => ({
  id: 'need-1',
  description: 'Need a makeup artist tomorrow',
  status: NeedStatus.OPEN,
  createdAt: CREATED_AT,
  price: 120,
  urgency: NeedUrgency.HIGH,
  lat: 52.13,
  lng: -106.67,
  expiresAt: new Date('2026-08-21T09:00:00.000Z'),
  matchedBusinessCount: 3,
  noMatchReason: null,
  matchRadiusKm: 25,
  matchedAt: CREATED_AT,
  category: { id: 'cat-1', title: 'Makeup Artist' },
  user: { id: 'user-1', username: 'ann', email: null, phone: null, address: { city: 'Saskatoon' } },
  updatedAt: CREATED_AT,
  _count: { offers: 2 },
  ...overrides,
});

/** `groupBy` result row, as Prisma returns it for `_count: { _all: true }`. */
const group = (status: NeedNotificationStatus, count: number) => ({
  status,
  _count: { _all: count },
});

/** A delivery row shaped like the service's `select`. */
const makeDelivery = (businessId: string, status: NeedNotificationStatus, name: string) => ({
  businessId,
  status,
  failureReason: null,
  failureDetail: null,
  attemptedAt: CREATED_AT,
  sentAt: SENT_AT,
  deliveredAt: null,
  openedAt: null,
  business: { name },
});

/**
 * The cursor is opaque to callers, so the tests build and read it the same way the endpoint
 * does — asserting on the base64 string itself would only pin down the encoding.
 */
const encodeCursor = (payload: AdminNeedNotificationCursor): string =>
  Buffer.from(JSON.stringify(payload)).toString('base64');

const decodeCursor = (cursor: string | null): AdminNeedNotificationCursor => {
  if (!cursor) {
    throw new Error('Expected a cursor');
  }
  return JSON.parse(Buffer.from(cursor, 'base64').toString('utf8'));
};

describe('AdminService — need notification delivery', () => {
  let service: AdminService;
  let findUniqueNeed: jest.Mock;
  let groupBy: jest.Mock;
  let findManyDeliveries: jest.Mock;

  beforeEach(async () => {
    findUniqueNeed = jest.fn().mockResolvedValue(makeNeed());
    groupBy = jest.fn().mockResolvedValue([]);
    findManyDeliveries = jest.fn().mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        {
          provide: PrismaService,
          useValue: {
            need: { findUnique: findUniqueNeed },
            needNotificationDelivery: { groupBy, findMany: findManyDeliveries },
          },
        },
        { provide: LaunchProgramService, useValue: {} },
        { provide: NotificationsService, useValue: { sendNeedMatchNotification: jest.fn() } },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
  });

  // ── funnel ────────────────────────────────────────────────────────────────

  it('should count the funnel cumulatively — a row past a rung is counted on it', async () => {
    groupBy.mockResolvedValue([
      group(NeedNotificationStatus.SENT, 4),
      group(NeedNotificationStatus.DELIVERED, 2),
      group(NeedNotificationStatus.OPENED, 1),
      group(NeedNotificationStatus.FAILED, 3),
    ]);

    const result = await service.getNeed('need-1');

    expect(result.notificationStats).toEqual({
      attempted: 10,
      sent: 7,
      delivered: 3,
      opened: 1,
      failed: 3,
      tracked: true,
    });
  });

  it('should fall back to matchedBusinessCount and flag the need as untracked', async () => {
    groupBy.mockResolvedValue([]);

    const result = await service.getNeed('need-1');

    expect(result.notificationStats).toEqual({
      attempted: 3,
      sent: 0,
      delivered: 0,
      opened: 0,
      failed: 0,
      tracked: false,
    });
  });

  it('should report zero attempted when nothing matched and nothing was tracked', async () => {
    findUniqueNeed.mockResolvedValue(makeNeed({ matchedBusinessCount: null }));

    const result = await service.getNeed('need-1');

    expect(result.notificationStats.attempted).toBe(0);
    expect(result.notificationStats.tracked).toBe(false);
  });

  it('should 404 on an unknown need', async () => {
    findUniqueNeed.mockResolvedValue(null);

    await expect(service.getNeed('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  // ── recipient list ────────────────────────────────────────────────────────

  it('should map a delivery row to the DTO, flattening the business name', async () => {
    findManyDeliveries.mockResolvedValue([
      {
        businessId: 'biz-1',
        status: NeedNotificationStatus.FAILED,
        failureReason: NeedNotificationFailure.INVALID_TOKEN,
        failureDetail: 'BadDeviceToken',
        attemptedAt: CREATED_AT,
        sentAt: null,
        deliveredAt: null,
        openedAt: null,
        business: { name: 'Suchi makeover studio' },
      },
      {
        businessId: 'biz-2',
        status: NeedNotificationStatus.SENT,
        failureReason: null,
        failureDetail: null,
        attemptedAt: CREATED_AT,
        sentAt: SENT_AT,
        deliveredAt: null,
        openedAt: null,
        business: { name: 'Glow studio' },
      },
    ]);

    const result = await service.getNeedNotifications('need-1', {});

    expect(result.items).toEqual([
      {
        businessId: 'biz-1',
        businessName: 'Suchi makeover studio',
        status: NeedNotificationStatus.FAILED,
        failureReason: NeedNotificationFailure.INVALID_TOKEN,
        failureDetail: 'BadDeviceToken',
        attemptedAt: CREATED_AT.toISOString(),
        sentAt: null,
        deliveredAt: null,
        openedAt: null,
      },
      {
        businessId: 'biz-2',
        businessName: 'Glow studio',
        status: NeedNotificationStatus.SENT,
        failureReason: null,
        failureDetail: null,
        attemptedAt: CREATED_AT.toISOString(),
        sentAt: SENT_AT.toISOString(),
        deliveredAt: null,
        openedAt: null,
      },
    ]);
  });

  it('should pull failures to the top and break ties on businessId', async () => {
    await service.getNeedNotifications('need-1', {});

    expect(findManyDeliveries).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ needId: 'need-1' }, {}] },
        take: 51,
        // `status` is a Postgres enum with FAILED declared last, so `desc` puts it first.
        // `businessId` closes the ordering — business names are not unique.
        orderBy: [{ status: 'desc' }, { business: { name: 'asc' } }, { businessId: 'asc' }],
      }),
    );
  });

  it('should 404 the list on an unknown need instead of returning an empty one', async () => {
    findUniqueNeed.mockResolvedValue(null);

    await expect(service.getNeedNotifications('nope', {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(findManyDeliveries).not.toHaveBeenCalled();
  });

  // ── pagination ────────────────────────────────────────────────────────────

  it('should honour the requested limit by over-fetching one row', async () => {
    await service.getNeedNotifications('need-1', { limit: 10 });

    expect(findManyDeliveries).toHaveBeenCalledWith(expect.objectContaining({ take: 11 }));
  });

  it('should trim the extra row and hand back a cursor for the last kept one', async () => {
    findManyDeliveries.mockResolvedValue([
      makeDelivery('biz-1', NeedNotificationStatus.FAILED, 'Alpha'),
      makeDelivery('biz-2', NeedNotificationStatus.SENT, 'Bravo'),
      makeDelivery('biz-3', NeedNotificationStatus.SENT, 'Charlie'),
    ]);

    const result = await service.getNeedNotifications('need-1', { limit: 2 });

    expect(result.items.map((item) => item.businessId)).toEqual(['biz-1', 'biz-2']);
    expect(result.meta.hasNextPage).toBe(true);
    expect(decodeCursor(result.meta.nextCursor)).toEqual({
      status: NeedNotificationStatus.SENT,
      businessName: 'Bravo',
      businessId: 'biz-2',
    });
  });

  it('should close the list when the page is not full', async () => {
    findManyDeliveries.mockResolvedValue([
      makeDelivery('biz-1', NeedNotificationStatus.FAILED, 'Alpha'),
      makeDelivery('biz-2', NeedNotificationStatus.SENT, 'Bravo'),
    ]);

    const result = await service.getNeedNotifications('need-1', { limit: 2 });

    expect(result.items).toHaveLength(2);
    expect(result.meta).toEqual({ hasNextPage: false, nextCursor: null });
  });

  it('should resume from a cursor across all three sort keys', async () => {
    await service.getNeedNotifications('need-1', {
      cursor: encodeCursor({
        status: NeedNotificationStatus.OPENED,
        businessName: 'Bravo',
        businessId: 'biz-2',
      }),
    });

    expect(findManyDeliveries).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { needId: 'need-1' },
            {
              OR: [
                // Prisma has no `lt` for enums, so the tail of the ladder is spelled out.
                {
                  status: {
                    in: [
                      NeedNotificationStatus.DELIVERED,
                      NeedNotificationStatus.SENT,
                      NeedNotificationStatus.ATTEMPTED,
                    ],
                  },
                },
                {
                  status: NeedNotificationStatus.OPENED,
                  business: { name: { gt: 'Bravo' } },
                },
                {
                  status: NeedNotificationStatus.OPENED,
                  business: { name: 'Bravo' },
                  businessId: { gt: 'biz-2' },
                },
              ],
            },
          ],
        },
      }),
    );
  });

  it('should leave no status behind when the cursor sits on the last rung', async () => {
    await service.getNeedNotifications('need-1', {
      cursor: encodeCursor({
        status: NeedNotificationStatus.ATTEMPTED,
        businessName: 'Zulu',
        businessId: 'biz-9',
      }),
    });

    const where = findManyDeliveries.mock.calls[0][0].where;
    expect(where.AND[1].OR[0]).toEqual({ status: { in: [] } });
  });

  it('should reject a malformed cursor with 400 rather than querying', async () => {
    await expect(
      service.getNeedNotifications('need-1', { cursor: 'not-base64-json' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(findManyDeliveries).not.toHaveBeenCalled();
  });

  it('should reject a cursor carrying a status that is not in the enum', async () => {
    const cursor = Buffer.from(
      JSON.stringify({ status: 'BOUNCED', businessName: 'Alpha', businessId: 'biz-1' }),
    ).toString('base64');

    await expect(service.getNeedNotifications('need-1', { cursor })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
