import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { GamificationEventType } from '@prisma/client';
import { Job, UnrecoverableError } from 'bullmq';

import { GamificationProcessor } from '../../src/modules/gamification/gamification.processor';
import { GamificationService } from '../../src/modules/gamification/gamification.service';

describe('GamificationProcessor', () => {
  let processor: GamificationProcessor;
  let gamificationService: { processEvent: jest.Mock };

  beforeEach(() => {
    gamificationService = { processEvent: jest.fn() };

    // Instantiate directly — WorkerHost requires a Redis connection via
    // NestJS DI, which we don't need for unit-testing the process() method.
    processor = new GamificationProcessor(gamificationService as unknown as GamificationService);
  });

  const makeJob = (overrides?: Partial<Job['data']>) =>
    ({
      id: 'job-1',
      data: {
        userId: 'user-1',
        eventType: GamificationEventType.COMPLETED_BOOKING,
        idempotencyKey: 'booking:abc:completed',
        ...overrides,
      },
    }) as Job;

  // ── process ───────────────────────────────────────────────

  describe('process', () => {
    it('should call processEvent with job data', async () => {
      const job = makeJob({ metadata: { bookingId: 'abc' } });

      await processor.process(job);

      expect(gamificationService.processEvent).toHaveBeenCalledWith(
        'user-1',
        GamificationEventType.COMPLETED_BOOKING,
        'booking:abc:completed',
        { bookingId: 'abc' },
      );
    });

    it('should wrap BadRequestException as UnrecoverableError', async () => {
      gamificationService.processEvent.mockRejectedValue(new BadRequestException('User not found'));

      await expect(processor.process(makeJob())).rejects.toThrow(UnrecoverableError);
    });

    it('should wrap InternalServerErrorException as UnrecoverableError', async () => {
      gamificationService.processEvent.mockRejectedValue(
        new InternalServerErrorException('Invariant violation'),
      );

      await expect(processor.process(makeJob())).rejects.toThrow(UnrecoverableError);
    });

    it('should rethrow unknown errors for retry', async () => {
      const error = new Error('DB connection lost');
      gamificationService.processEvent.mockRejectedValue(error);

      await expect(processor.process(makeJob())).rejects.toThrow('DB connection lost');
      await expect(processor.process(makeJob())).rejects.not.toBeInstanceOf(UnrecoverableError);
    });
  });
});
