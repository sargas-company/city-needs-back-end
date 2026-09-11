import { NeedStatus, OfferStatus } from '@prisma/client';
import { Job } from 'bullmq';

import { NeedExpirationProcessor } from '../../src/modules/needs/need-expiration.processor';
import { NEED_EXPIRATION_JOB } from '../../src/modules/needs/need-expiration.scheduler';
import { NEED_ACTIVE_STATUSES } from '../../src/modules/needs/need-status.constants';
import { PrismaService } from '../../src/prisma/prisma.service';

const makePrisma = () => ({
  need: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
  offer: { updateMany: jest.fn() },
  $transaction: jest.fn().mockResolvedValue([]),
  $executeRaw: jest.fn().mockResolvedValue(0),
});

const job = { name: NEED_EXPIRATION_JOB } as Job;

describe('NeedExpirationProcessor', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let processor: NeedExpirationProcessor;

  beforeEach(() => {
    prisma = makePrisma();
    processor = new NeedExpirationProcessor(prisma as unknown as PrismaService);
    jest.spyOn(processor['logger'], 'log').mockImplementation();
    jest.spyOn(processor['logger'], 'debug').mockImplementation();
    jest.spyOn(processor['logger'], 'error').mockImplementation();
  });

  it('ignores jobs of other names', async () => {
    await processor.process({ name: 'something-else' } as Job);

    expect(prisma.need.findMany).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('expires needs in any active status together with their active offers', async () => {
    prisma.need.findMany.mockResolvedValue([{ id: 'need-1' }, { id: 'need-2' }]);

    await processor.process(job);

    expect(prisma.need.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: { in: NEED_ACTIVE_STATUSES } }),
      }),
    );
    expect(prisma.offer.updateMany).toHaveBeenCalledWith({
      where: { needId: { in: ['need-1', 'need-2'] }, status: OfferStatus.ACTIVE },
      data: { status: OfferStatus.EXPIRED },
    });
    expect(prisma.need.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['need-1', 'need-2'] }, status: { in: NEED_ACTIVE_STATUSES } },
      data: { status: NeedStatus.EXPIRED, closedAt: expect.any(Date) },
    });
  });

  it('auto-completes stale in-progress needs even when nothing expired', async () => {
    await processor.process(job);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('still auto-completes when expiration fails, and reports the failure', async () => {
    prisma.need.findMany.mockRejectedValue(new Error('db down'));

    await expect(processor.process(job)).rejects.toThrow('db down');
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('still expires when auto-completion fails, and reports the failure', async () => {
    prisma.need.findMany.mockResolvedValue([{ id: 'need-1' }]);
    prisma.$executeRaw.mockRejectedValue(new Error('raw boom'));

    await expect(processor.process(job)).rejects.toThrow('raw boom');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
