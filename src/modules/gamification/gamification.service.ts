import { randomUUID } from 'crypto';

import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BookingStatus, GamificationEventType, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from 'src/prisma/prisma.service';

import {
  calculateLevel,
  EVENT_POINTS,
  getNextLevelThreshold,
  LEVEL_UP_EVENT,
} from './gamification.constants';
import { GamificationJobPayload } from './gamification.processor';

@Injectable()
export class GamificationService {
  private readonly logger = new Logger(GamificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    @InjectQueue('gamification')
    private readonly gamificationQueue: Queue<GamificationJobPayload>,
  ) {}

  async enqueueEvent(
    userId: string,
    eventType: GamificationEventType,
    idempotencyKey: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.gamificationQueue.add(
      'process-gamification-event',
      { userId, eventType, idempotencyKey, metadata },
      { attempts: 5, backoff: { type: 'exponential', delay: 1000 } },
    );
  }

  async processEvent(
    userId: string,
    eventType: GamificationEventType,
    idempotencyKey: string,
    metadata?: Record<string, unknown>,
  ) {
    const points = EVENT_POINTS[eventType];

    if (points <= 0) {
      throw new BadRequestException(`Invalid points value for event type: ${eventType}`);
    }

    // Verify user exists before entering transaction
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) {
      throw new BadRequestException(`User ${userId} not found`);
    }

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        // SYNC: gamification_point_balances columns
        // Atomic upsert + row lock in a single statement pair:
        // 1) INSERT ON CONFLICT DO NOTHING — creates row if first event for user
        // 2) SELECT FOR UPDATE — acquires row lock for serialization
        const balanceId = randomUUID();
        await tx.$queryRaw`
          INSERT INTO gamification_point_balances ("id", "userId", "totalPoints", "currentLevel", "createdAt", "updatedAt")
          VALUES (${balanceId}::uuid, ${userId}, 0, 1, NOW(), NOW())
          ON CONFLICT ("userId") DO NOTHING
        `;

        const rows = await tx.$queryRaw<
          { id: string; totalPoints: number; currentLevel: number }[]
        >`
          SELECT "id", "totalPoints", "currentLevel"
          FROM gamification_point_balances
          WHERE "userId" = ${userId}
          FOR UPDATE
        `;

        const balance = rows[0];
        if (!balance) {
          throw new InternalServerErrorException(
            `Invariant violation: PointBalance row missing after upsert for userId=${userId}`,
          );
        }

        const transaction = await tx.gamificationTransaction.create({
          data: {
            userId,
            eventType,
            points,
            idempotencyKey,
            metadata: (metadata as Prisma.InputJsonValue) ?? Prisma.DbNull,
          },
        });

        const newTotalPoints = balance.totalPoints + points;
        const newLevel = calculateLevel(newTotalPoints);
        const levelUp = newLevel > balance.currentLevel;

        await tx.gamificationPointBalance.update({
          where: { userId },
          data: {
            totalPoints: newTotalPoints,
            currentLevel: newLevel,
          },
        });

        if (levelUp) {
          await tx.gamificationLevelUpEvent.create({
            data: {
              userId,
              fromLevel: balance.currentLevel,
              toLevel: newLevel,
              triggeredByTransactionId: transaction.id,
            },
          });
        }

        return {
          totalPoints: newTotalPoints,
          currentLevel: newLevel,
          levelUp,
        };
      });

      // Emit level-up event outside transaction — must not affect main flow
      if (result.levelUp) {
        try {
          this.eventEmitter.emit(LEVEL_UP_EVENT, {
            userId,
            currentLevel: result.currentLevel,
            totalPoints: result.totalPoints,
          });
        } catch (emitError) {
          this.logger.error(`Failed to emit ${LEVEL_UP_EVENT} for userId=${userId}`, emitError);
        }
      }

      return result;
    } catch (error) {
      // Idempotency: unique constraint violation specifically on idempotencyKey
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        (error.meta?.target as string[])?.includes('idempotencyKey')
      ) {
        this.logger.debug(`Duplicate idempotencyKey: ${idempotencyKey}, returning current state`);
        // NOTE: getUserStatus is called outside the failed transaction.
        // Another concurrent request may have changed the balance between
        // the P2002 error and this read (eventual consistency). This is
        // acceptable — the response reflects the latest committed state.
        const status = await this.getUserStatus(userId);
        return {
          totalPoints: status.totalPoints,
          currentLevel: status.currentLevel,
          levelUp: false,
        };
      }

      // FK violation — user deleted between pre-check and transaction
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new BadRequestException(`User ${userId} not found`);
      }

      throw error;
    }
  }

  async getUserStatus(userId: string) {
    const [balance, completedBookingsCount, reviewsCount] = await Promise.all([
      this.prisma.gamificationPointBalance.findUnique({ where: { userId } }),
      this.prisma.booking.count({
        where: { userId, status: BookingStatus.COMPLETED },
      }),
      this.prisma.review.count({ where: { userId } }),
    ]);

    const totalPoints = balance?.totalPoints ?? 0;
    const currentLevel = balance?.currentLevel ?? 1;
    const nextLevelAt = getNextLevelThreshold(currentLevel);

    return {
      totalPoints,
      currentLevel,
      nextLevelAt,
      pointsToNextLevel: nextLevelAt !== null ? nextLevelAt - totalPoints : null,
      completedBookingsCount,
      reviewsCount,
    };
  }

  async getPointHistory(
    userId: string,
    query: { cursor?: string; limit?: number; eventType?: GamificationEventType },
  ) {
    const limit = query.limit ?? 20;

    const where: Prisma.GamificationTransactionWhereInput = {
      userId,
      ...(query.eventType && { eventType: query.eventType }),
    };

    const items = await this.prisma.gamificationTransaction.findMany({
      where,
      take: limit + 1,
      ...(query.cursor && {
        cursor: { id: query.cursor },
        skip: 1,
      }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const hasNextPage = items.length > limit;
    const data = hasNextPage ? items.slice(0, limit) : items;
    const nextCursor = hasNextPage ? data[data.length - 1].id : null;

    return {
      data,
      meta: {
        nextCursor,
        hasNextPage,
      },
    };
  }
}
