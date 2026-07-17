import { ForbiddenException, Injectable, Logger } from '@nestjs/common';

import { PrismaService } from '../../../prisma/prisma.service';
import { BillingService, BusinessPlan } from '../billing.service';
import { BILLING_LIMITS } from '../config/billing-limits.config';

export type PlanLimits = {
  reels: number;
};

@Injectable()
export class BillingLimitsService {
  private readonly logger = new Logger(BillingLimitsService.name);

  constructor(
    private readonly billingService: BillingService,
    private readonly prisma: PrismaService,
  ) {}

  getPlanLimits(plan: BusinessPlan): PlanLimits {
    return { ...BILLING_LIMITS[plan] };
  }

  async getBusinessLimits(businessId: string): Promise<PlanLimits> {
    const plan = await this.billingService.getBusinessPlan(businessId);
    const business = await this.prisma.business.findUnique({ where: { id: businessId } });

    if (plan === BusinessPlan.FREE && business?.launchProgramStatus === 'ACTIVE') {
      return this.getPlanLimits(BusinessPlan.PAID);
    }
    return this.getPlanLimits(plan);
  }

  async checkReelLimit(businessId: string): Promise<void> {
    const limits = await this.getBusinessLimits(businessId);

    const activeReelsCount = await this.prisma.reel.count({
      where: {
        businessId,
        status: 'ACTIVE',
      },
    });

    if (activeReelsCount >= limits.reels) {
      throw new ForbiddenException('Reel limit reached for current plan');
    }
  }

  /**
   * Reconciles reel `status` with the business's current plan limit, in both
   * directions: archives the oldest reels beyond the limit, and reactivates
   * the newest archived reels if the limit has grown (e.g. subscription
   * resumed/upgraded). Reels have no owner-driven archive concept, so any
   * ARCHIVED reel today was archived by this method and is safe to restore.
   */
  async enforcePlanLimits(businessId: string): Promise<void> {
    const limits = await this.getBusinessLimits(businessId);

    const reels = await this.prisma.reel.findMany({
      where: {
        businessId,
        status: { in: ['ACTIVE', 'ARCHIVED'] },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, status: true },
    });

    // `reels` is sorted newest-first, so the first `limits.reels` ids are exactly
    // the ones that should end up ACTIVE regardless of their current status.
    const targetActiveIds = new Set(reels.slice(0, limits.reels).map((r) => r.id));

    // Currently ACTIVE but fell outside the target set (limit shrank) -> archive.
    const toArchive = reels.filter((r) => r.status === 'ACTIVE' && !targetActiveIds.has(r.id));
    // Currently ARCHIVED but now falls inside the target set (limit grew) -> reactivate.
    const toActivate = reels.filter((r) => r.status === 'ARCHIVED' && targetActiveIds.has(r.id));

    if (toArchive.length === 0 && toActivate.length === 0) {
      return;
    }

    await this.prisma.$transaction([
      ...(toArchive.length > 0
        ? [
            this.prisma.reel.updateMany({
              where: { id: { in: toArchive.map((r) => r.id) } },
              data: { status: 'ARCHIVED' },
            }),
          ]
        : []),
      ...(toActivate.length > 0
        ? [
            this.prisma.reel.updateMany({
              where: { id: { in: toActivate.map((r) => r.id) } },
              data: { status: 'ACTIVE' },
            }),
          ]
        : []),
    ]);

    if (toArchive.length > 0) {
      this.logger.warn(
        `Business ${businessId} exceeded reel limit. Archived ${toArchive.length} reels`,
      );
    }
    if (toActivate.length > 0) {
      this.logger.log(
        `Business ${businessId} reel limit increased. Reactivated ${toActivate.length} reels`,
      );
    }
  }
}
