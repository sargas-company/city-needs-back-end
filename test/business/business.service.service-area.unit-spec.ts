import { BadRequestException } from '@nestjs/common';
import { Business, ServiceAreaType, User } from '@prisma/client';

import { LONG_DISTANCE_THRESHOLD_KM } from '../../src/modules/business/business.constants';
import { BusinessService } from '../../src/modules/business/business.service';
import { BusinessHoursService } from '../../src/modules/business-hours/business-hours.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { VideoProcessingService } from '../../src/modules/video-processing/video-processing.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { StorageService } from '../../src/storage/storage.service';

const user = { id: 'user-1' } as User;

const makeBusiness = (overrides: Partial<Business> = {}) =>
  ({
    id: 'business-1',
    categoryId: 'category-1',
    serviceAreaType: ServiceAreaType.RADIUS,
    serviceRadiusKm: 20,
    acceptsLongDistance: false,
    ...overrides,
  }) as Business;

const LOCATION = { lat: 52.13, lng: -106.67 };

const makePrisma = (business: Business, location: typeof LOCATION | null = LOCATION) => {
  const update = jest
    .fn()
    .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...business, ...data }),
    );
  const snapshot = jest.fn().mockResolvedValue({});

  return {
    update,
    snapshot,
    prisma: {
      business: { findUnique: jest.fn().mockResolvedValue(business), update },
      category: { findUnique: jest.fn().mockResolvedValue({ slug: 'plumbers' }) },
      $transaction: jest.fn().mockImplementation((fn: (tx: unknown) => unknown) =>
        Promise.resolve(
          fn({
            business: { update },
            location: { findUnique: jest.fn().mockResolvedValue(location) },
            businessServiceAreaHistory: { create: snapshot },
          }),
        ),
      ),
    },
  };
};

const makeService = (business: Business, location: typeof LOCATION | null = LOCATION) => {
  const { prisma, update, snapshot } = makePrisma(business, location);
  const backfill = jest.fn().mockResolvedValue(undefined);
  const service = new BusinessService(
    prisma as unknown as PrismaService,
    {} as BusinessHoursService,
    {} as StorageService,
    {} as VideoProcessingService,
    { sendServiceAreaExpandedNotification: backfill } as unknown as NotificationsService,
  );

  return { service, update, snapshot, backfill };
};

describe('BusinessService.updateProfile — service area', () => {
  it('rejects a radius above the long-distance threshold when the flag is off', async () => {
    const { service, update } = makeService(makeBusiness());

    await expect(service.updateProfile(user, { serviceRadiusKm: 800 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('accepts the same radius when the flag comes in the same request', async () => {
    const { service, update } = makeService(makeBusiness());

    const result = await service.updateProfile(user, {
      serviceRadiusKm: 800,
      acceptsLongDistance: true,
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { serviceRadiusKm: 800, acceptsLongDistance: true } }),
    );
    expect(result.serviceRadiusKm).toBe(800);
    expect(result.acceptsLongDistance).toBe(true);
  });

  it('validates the resulting state: turning the flag off alone cannot leave a long radius behind', async () => {
    const { service, update } = makeService(
      makeBusiness({ serviceRadiusKm: 800, acceptsLongDistance: true }),
    );

    await expect(
      service.updateProfile(user, { acceptsLongDistance: false }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('allows a long radius without the flag while the area type is REMOTE', async () => {
    const { service, update } = makeService(
      makeBusiness({ serviceAreaType: ServiceAreaType.REMOTE }),
    );

    const result = await service.updateProfile(user, { serviceRadiusKm: 800 });

    expect(update).toHaveBeenCalled();
    expect(result.serviceAreaType).toBe(ServiceAreaType.REMOTE);
  });

  it('keeps the stored radius when switching to REMOTE', async () => {
    const { service, update } = makeService(makeBusiness({ serviceRadiusKm: 50 }));

    const result = await service.updateProfile(user, {
      serviceAreaType: ServiceAreaType.REMOTE,
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { serviceAreaType: ServiceAreaType.REMOTE } }),
    );
    expect(result.serviceRadiusKm).toBe(50);
  });

  it(`accepts a radius exactly at the ${LONG_DISTANCE_THRESHOLD_KM} km threshold without the flag`, async () => {
    const { service, update } = makeService(makeBusiness());

    await service.updateProfile(user, { serviceRadiusKm: LONG_DISTANCE_THRESHOLD_KM });

    expect(update).toHaveBeenCalled();
  });
});

describe('BusinessService.updateProfile — service area history', () => {
  it('appends a snapshot of the resulting area when the radius changes', async () => {
    const { service, snapshot } = makeService(makeBusiness({ serviceRadiusKm: 20 }));

    await service.updateProfile(user, { serviceRadiusKm: 50 });

    expect(snapshot).toHaveBeenCalledWith({
      data: {
        businessId: 'business-1',
        serviceAreaType: ServiceAreaType.RADIUS,
        serviceRadiusKm: 50,
        // Carried forward untouched: a snapshot describes the whole area, so a row with the
        // new radius and no point would read as a business that had moved to nowhere.
        lat: LOCATION.lat,
        lng: LOCATION.lng,
        validFrom: expect.any(Date),
      },
    });
  });

  it('appends a snapshot when only the area type changes', async () => {
    const { service, snapshot } = makeService(makeBusiness({ serviceRadiusKm: 20 }));

    await service.updateProfile(user, { serviceAreaType: ServiceAreaType.REMOTE });

    expect(snapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          serviceAreaType: ServiceAreaType.REMOTE,
          serviceRadiusKm: 20,
        }),
      }),
    );
  });

  it('writes no snapshot when the edit leaves the service area untouched', async () => {
    const { service, update, snapshot } = makeService(makeBusiness());

    await service.updateProfile(user, { name: 'New name' });

    expect(update).toHaveBeenCalled();
    expect(snapshot).not.toHaveBeenCalled();
  });

  it('writes no snapshot when the request repeats the values the business already has', async () => {
    const { service, snapshot } = makeService(makeBusiness({ serviceRadiusKm: 20 }));

    await service.updateProfile(user, {
      serviceAreaType: ServiceAreaType.RADIUS,
      serviceRadiusKm: 20,
    });

    expect(snapshot).not.toHaveBeenCalled();
  });

  it('snapshots a null point for a business that has no location yet', async () => {
    const { service, snapshot } = makeService(makeBusiness(), null);

    await service.updateProfile(user, { serviceRadiusKm: 50 });

    expect(snapshot).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lat: null, lng: null }) }),
    );
  });
});

describe('BusinessService.updateProfile — service area backfill', () => {
  it('queues a backfill when the radius grows', async () => {
    const { service, backfill } = makeService(makeBusiness({ serviceRadiusKm: 20 }));

    await service.updateProfile(user, { serviceRadiusKm: 50 });

    // The radius as it was before the edit: it is the inner edge of the ring that just opened,
    // and the backfill needs it to tell a genuinely new need from one that was always in range.
    expect(backfill).toHaveBeenCalledWith({ businessId: 'business-1', previousRadiusKm: 20 });
  });

  it('queues a backfill when the business goes REMOTE, even on a smaller radius', async () => {
    const { service, backfill } = makeService(makeBusiness({ serviceRadiusKm: 50 }));

    await service.updateProfile(user, {
      serviceAreaType: ServiceAreaType.REMOTE,
      serviceRadiusKm: 5,
    });

    expect(backfill).toHaveBeenCalledWith({ businessId: 'business-1', previousRadiusKm: 50 });
  });

  it('queues nothing when the radius shrinks', async () => {
    const { service, snapshot, backfill } = makeService(makeBusiness({ serviceRadiusKm: 50 }));

    await service.updateProfile(user, { serviceRadiusKm: 5 });

    // The area did move — the history row proves the edit landed — but nothing has come into
    // reach, so there is nothing to tell the business about.
    expect(snapshot).toHaveBeenCalled();
    expect(backfill).not.toHaveBeenCalled();
  });

  it('queues nothing when a REMOTE business takes on a radius', async () => {
    const { service, backfill } = makeService(
      makeBusiness({ serviceAreaType: ServiceAreaType.REMOTE, serviceRadiusKm: 20 }),
    );

    await service.updateProfile(user, { serviceAreaType: ServiceAreaType.RADIUS });

    expect(backfill).not.toHaveBeenCalled();
  });

  it('queues nothing when the edit leaves the service area alone', async () => {
    const { service, backfill } = makeService(makeBusiness());

    await service.updateProfile(user, { name: 'New name' });

    expect(backfill).not.toHaveBeenCalled();
  });

  it('queues nothing when the request repeats the radius the business already has', async () => {
    const { service, backfill } = makeService(makeBusiness({ serviceRadiusKm: 20 }));

    await service.updateProfile(user, { serviceRadiusKm: 20 });

    expect(backfill).not.toHaveBeenCalled();
  });
});
