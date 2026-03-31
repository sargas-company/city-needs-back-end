import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import {
  BadRequestException,
  InternalServerErrorException,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import { GamificationEventType } from '@prisma/client';
import { Job, UnrecoverableError } from 'bullmq';

import { GamificationService } from './gamification.service';

export interface GamificationJobPayload {
  userId: string;
  eventType: GamificationEventType;
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
}

@Processor('gamification', {
  concurrency: 1,
})
export class GamificationProcessor extends WorkerHost implements OnModuleDestroy {
  private readonly logger = new Logger(GamificationProcessor.name);

  constructor(private readonly gamificationService: GamificationService) {
    super();
  }

  async process(job: Job<GamificationJobPayload>): Promise<void> {
    const { userId, eventType, idempotencyKey, metadata } = job.data;

    this.logger.log(
      `Processing gamification event: ${eventType} for user ${userId} (job ${job.id})`,
    );

    try {
      await this.gamificationService.processEvent(userId, eventType, idempotencyKey, metadata);
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof InternalServerErrorException) {
        this.logger.warn(`Non-retryable gamification error (job ${job.id}): ${error.message}`);
        throw new UnrecoverableError(error.message);
      }
      throw error;
    }
  }

  async onModuleDestroy() {
    await this.worker.close();
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job<GamificationJobPayload>) {
    this.logger.log(`Gamification job ${job.id} completed`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<GamificationJobPayload>, err: Error) {
    const { userId, eventType, idempotencyKey } = job.data;
    this.logger.error(
      `Gamification job ${job.id} failed (attempt ${job.attemptsMade}): ` +
        `userId=${userId}, eventType=${eventType}, idempotencyKey=${idempotencyKey}, ` +
        `error=${err.message}`,
    );
  }
}
