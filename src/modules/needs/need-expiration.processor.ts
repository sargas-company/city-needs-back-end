import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { NeedStatus, OfferStatus } from '@prisma/client';
import { Job } from 'bullmq';

import { PrismaService } from 'src/prisma/prisma.service';

import { NEED_EXPIRATION_JOB } from './need-expiration.scheduler';

@Processor('need-expiration')
export class NeedExpirationProcessor extends WorkerHost {
  private readonly logger = new Logger(NeedExpirationProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name !== NEED_EXPIRATION_JOB) return;

    try {
      const expiredNeeds = await this.prisma.need.findMany({
        where: { status: NeedStatus.OPEN, expiresAt: { lt: new Date() } },
        select: { id: true },
      });

      if (expiredNeeds.length === 0) {
        this.logger.debug('No expired needs found');
        return;
      }

      const needIds = expiredNeeds.map((n) => n.id);

      await this.prisma.$transaction([
        this.prisma.offer.updateMany({
          where: { needId: { in: needIds }, status: OfferStatus.ACTIVE },
          data: { status: OfferStatus.EXPIRED },
        }),
        this.prisma.need.updateMany({
          where: { id: { in: needIds }, status: NeedStatus.OPEN },
          data: { status: NeedStatus.EXPIRED },
        }),
      ]);

      this.logger.log(`Expired ${expiredNeeds.length} needs and their active offers`);
    } catch (error) {
      this.logger.error('Failed to process expired needs', error);
      throw error;
    }
  }
}
