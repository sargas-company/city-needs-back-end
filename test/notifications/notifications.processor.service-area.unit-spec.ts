import { BusinessStatus, NotificationType, Prisma, ServiceAreaType } from '@prisma/client';
import { Job } from 'bullmq';

import { ApnsService } from '../../src/apns/apns.service';
import { FirebaseService } from '../../src/firebase/firebase.service';
import { MailService } from '../../src/modules/mail/mail.service';
import {
  NotificationsProcessor,
  SERVICE_AREA_PUSH_CAP,
  type NeedCreatedBatchJobPayload,
  type ServiceAreaExpandedDispatchJobPayload,
} from '../../src/modules/notifications/notifications.processor';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

interface BusinessRow {
  id: string;
  ownerUserId: string;
  categoryId: string;
  status: BusinessStatus;
  serviceAreaType: ServiceAreaType;
  serviceRadiusKm: number;
  location: { lat: number; lng: number } | null;
}

const BUSINESS: BusinessRow = {
  id: 'business-1',
  ownerUserId: 'owner-1',
  categoryId: 'category-1',
  status: BusinessStatus.ACTIVE,
  serviceAreaType: ServiceAreaType.RADIUS,
  serviceRadiusKm: 50,
  location: { lat: 52.13, lng: -106.67 },
};

const makeNeeds = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `need-${i + 1}` }));

const makeHarness = (
  business: BusinessRow | null,
  needs: { id: string }[],
  overrides: { deliveryCreate?: jest.Mock } = {},
) => {
  const deliveryCreate = overrides.deliveryCreate ?? jest.fn().mockResolvedValue({});

  const prisma = {
    business: { findUnique: jest.fn().mockResolvedValue(business) },
    // Only the backfill's own SELECT goes through `$queryRaw` in this path.
    $queryRaw: jest.fn().mockResolvedValue(needs),
    $executeRaw: jest.fn().mockResolvedValue(needs.length),
    needNotificationDelivery: { create: deliveryCreate, updateMany: jest.fn() },
    notification: { create: jest.fn().mockResolvedValue({ id: 'notif-1' }), count: jest.fn() },
    // No devices: `sendPush` bails with NO_DEVICE, which still exercises the whole
    // notify-and-record path without standing up APNS or FCM.
    device: { findMany: jest.fn().mockResolvedValue([]) },
  };

  const processor = new NotificationsProcessor(
    prisma as unknown as PrismaService,
    {} as FirebaseService,
    { isConfigured: () => false } as unknown as ApnsService,
    {} as MailService,
    { emitCreated: jest.fn() } as unknown as NotificationsService,
    { add: jest.fn() } as never,
  );

  return { processor, prisma, deliveryCreate };
};

/**
 * Every bound value in a tagged-template call, including the ones nested inside the
 * `Prisma.Sql` fragments the query is assembled from.
 */
const boundValues = (args: unknown[]): unknown[] =>
  args.flatMap((arg) => {
    // Structural rather than `instanceof Prisma.Sql`: the generated client exports `Sql` as a
    // type only, so there is no constructor to test against at runtime.
    if (typeof arg === 'object' && arg !== null && 'values' in arg && 'strings' in arg) {
      return boundValues((arg as { values: unknown[] }).values);
    }

    return Array.isArray(arg) ? [] : [arg];
  });

const CHANGED_AT = '2026-09-13T12:00:00.000Z';

const run = (
  processor: NotificationsProcessor,
  businessId = 'business-1',
  changedAt = CHANGED_AT,
) =>
  processor.process({
    name: 'service-area-expanded-dispatch',
    data: { businessId, changedAt } satisfies ServiceAreaExpandedDispatchJobPayload,
  } as Job<ServiceAreaExpandedDispatchJobPayload>);

describe('NotificationsProcessor — service area backfill', () => {
  it('sends nothing for a business that is not ACTIVE', async () => {
    const { processor, prisma } = makeHarness(
      { ...BUSINESS, status: BusinessStatus.SUSPENDED },
      makeNeeds(3),
    );

    await run(processor);

    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('sends nothing for a business with no location', async () => {
    const { processor, prisma } = makeHarness({ ...BUSINESS, location: null }, makeNeeds(3));

    await run(processor);

    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('asks only for what the widening brought into reach, not for the whole new area', async () => {
    const { processor, prisma } = makeHarness(BUSINESS, makeNeeds(1));

    await run(processor);

    const [sql, ...args] = prisma.$queryRaw.mock.calls[0] as [string[], ...unknown[]];
    const text = sql.join('?');

    // The past has to reach the query, bounded by the moment of this change. Without it the
    // filter falls back to "no delivery row yet", which for a business that has never been
    // notified — a newly created one — means every need already sitting in its marketplace
    // looks newly reachable.
    expect(text).toContain('business_service_area_history');
    expect(text).toContain('need_notification_deliveries');
    expect(boundValues(args)).toContainEqual(new Date(CHANGED_AT));
  });

  it('sends nothing, and refreshes no counters, when nothing new is reachable', async () => {
    const { processor, prisma } = makeHarness(BUSINESS, []);

    await run(processor);

    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('notifies every need when the count sits under the cap', async () => {
    const { processor, prisma, deliveryCreate } = makeHarness(BUSINESS, makeNeeds(3));

    await run(processor);

    expect(deliveryCreate).toHaveBeenCalledTimes(3);
    expect(prisma.notification.create).toHaveBeenCalledTimes(3);
    expect(prisma.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'owner-1',
          type: NotificationType.NEED_CREATED_NEARBY,
          data: { needId: 'need-1' },
        }),
      }),
    );
  });

  it('caps the pushes but still refreshes the counters of every reachable need', async () => {
    const total = SERVICE_AREA_PUSH_CAP + 7;
    const { processor, prisma, deliveryCreate } = makeHarness(BUSINESS, makeNeeds(total));

    await run(processor);

    expect(deliveryCreate).toHaveBeenCalledTimes(SERVICE_AREA_PUSH_CAP);
    expect(prisma.notification.create).toHaveBeenCalledTimes(SERVICE_AREA_PUSH_CAP);

    // The counter refresh is the half that must not be capped: a need the business now reaches
    // counts as matched whether or not a push fitted.
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    const params = boundValues(prisma.$executeRaw.mock.calls[0].slice(1) as unknown[]);
    for (const need of makeNeeds(total)) {
      expect(params).toContain(need.id);
    }
  });

  it('sends no second push for a need the business was already told about', async () => {
    // The unique index rejects the insert; the pair has already been notified by the
    // need-created fan-out, so the backfill must leave it alone.
    const deliveryCreate = jest
      .fn()
      .mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      )
      .mockResolvedValue({});

    const { processor, prisma } = makeHarness(BUSINESS, makeNeeds(3), { deliveryCreate });

    await run(processor);

    expect(deliveryCreate).toHaveBeenCalledTimes(3);
    expect(prisma.notification.create).toHaveBeenCalledTimes(2);
    expect(prisma.notification.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ data: { needId: 'need-1' } }) }),
    );
  });
});

describe('NotificationsProcessor — need-created batch', () => {
  it('sends each matched business exactly one notification for the need', async () => {
    const { processor, prisma } = makeHarness(BUSINESS, []);

    await processor.process({
      name: 'need-created-batch',
      data: {
        needId: 'need-1',
        recipients: [
          { ownerUserId: 'owner-1', businessId: 'business-1' },
          { ownerUserId: 'owner-2', businessId: 'business-2' },
        ],
      },
    } as Job<NeedCreatedBatchJobPayload>);

    // One per business, and all of them about this need alone: a business must never be handed
    // the backlog of every need it happens to match just because a new one was posted.
    expect(prisma.notification.create).toHaveBeenCalledTimes(2);
    for (const call of prisma.notification.create.mock.calls as [
      { data: { userId: string; data: unknown } },
    ][]) {
      expect(call[0].data.data).toEqual({ needId: 'need-1' });
    }
    expect(
      (prisma.notification.create.mock.calls as [{ data: { userId: string } }][]).map(
        ([call]) => call.data.userId,
      ),
    ).toEqual(['owner-1', 'owner-2']);
  });
});
