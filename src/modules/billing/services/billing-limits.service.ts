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

  async enforcePlanLimits(businessId: string): Promise<void> {
    const limits = await this.getBusinessLimits(businessId);

    const activeReels = await this.prisma.reel.findMany({
      where: {
        businessId,
        status: 'ACTIVE',
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });

    if (activeReels.length <= limits.reels) {
      return;
    }

    const reelsToArchive = activeReels.slice(limits.reels);
    const ids = reelsToArchive.map((r) => r.id);

    await this.prisma.reel.updateMany({
      where: { id: { in: ids } },
      data: { status: 'ARCHIVED' },
    });

    this.logger.warn(`Business ${businessId} exceeded reel limit. Archived ${ids.length} reels`);
  }
}
