import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { User, UserRole } from '@prisma/client';
import { successResponse } from 'src/common/utils/response.util';
import { PrismaService } from 'src/prisma/prisma.service';
import Stripe from 'stripe';

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: Stripe,
  ) {}

  async getProducts() {
    const products = await this.prisma.billingProduct.findMany({
      where: { active: true, kind: 'SUBSCRIPTION' },
      orderBy: { createdAt: 'asc' },
    });

    return successResponse({
      data: products.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
      })),
    });
  }

  async getPrices(productId: string) {
    const prices = await this.prisma.billingPrice.findMany({
      where: {
        productId,
        active: true,
      },
      orderBy: [{ interval: 'asc' }, { intervalCount: 'asc' }, { sortOrder: 'asc' }],
    });

    return successResponse({
      data: prices.map((p) => ({
        stripePriceId: p.stripePriceId,
        nickname: p.nickname,
        amount: p.amount,
        currency: p.currency,
        interval: p.interval,
        intervalCount: p.intervalCount,
      })),
    });
  }

  async cancelAtPeriodEnd(user: User) {
    if (user.role !== UserRole.BUSINESS_OWNER) {
      throw new ForbiddenException('Only business owner can cancel subscription');
    }

    const business = await this.prisma.business.findUnique({
      where: { ownerUserId: user.id },
    });

    if (!business) {
      throw new BadRequestException('Business not found');
    }

    const subscription = await this.prisma.billingSubscription.findFirst({
      where: {
        businessId: business.id,
        status: {
          in: ['ACTIVE', 'TRIALING', 'PAST_DUE'],
        },
        cancelAtPeriodEnd: false,
      },
      select: {
        stripeSubscriptionId: true,
        currentPeriodEndAt: true,
      },
    });

    if (!subscription) {
      throw new BadRequestException('No active subscription to cancel');
    }

    await this.stripe.subscriptions.update(subscription.stripeSubscriptionId, {
      cancel_at_period_end: true,
    });

    return {
      currentPeriodEndAt: subscription.currentPeriodEndAt,
    };
  }

  async resumeSubscription(user: User) {
    if (user.role !== UserRole.BUSINESS_OWNER) {
      throw new ForbiddenException('Only business owner can resume subscription');
    }

    const business = await this.prisma.business.findUnique({
      where: { ownerUserId: user.id },
    });

    if (!business) {
      throw new BadRequestException('Business not found');
    }

    const subscription = await this.prisma.billingSubscription.findFirst({
      where: {
        businessId: business.id,
        status: { in: ['ACTIVE', 'TRIALING', 'PAST_DUE'] },
        cancelAtPeriodEnd: true,
      },
      select: {
        stripeSubscriptionId: true,
        currentPeriodEndAt: true,
      },
    });

    if (!subscription) {
      throw new BadRequestException('No subscription scheduled for cancellation');
    }

    try {
      await this.stripe.subscriptions.update(subscription.stripeSubscriptionId, {
        cancel_at_period_end: false,
      });
    } catch (err) {
      this.logger.error(
        `Failed to resume subscription ${subscription.stripeSubscriptionId}`,
        err instanceof Error ? err.stack : String(err),
      );
      throw new InternalServerErrorException('Failed to resume subscription');
    }

    return {
      currentPeriodEndAt: subscription.currentPeriodEndAt,
    };
  }

  async getInvoices(user: User, page: number, limit: number) {
    if (user.role !== UserRole.BUSINESS_OWNER) {
      throw new ForbiddenException('Only business owner can view invoices');
    }

    const business = await this.prisma.business.findUnique({
      where: { ownerUserId: user.id },
    });

    if (!business) {
      throw new BadRequestException('Business not found');
    }

    const where = {
      subscription: { businessId: business.id },
    };

    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.prisma.billingInvoice.findMany({
        where,
        orderBy: { issuedAt: 'desc' },
        skip,
        take: limit,
        select: {
          id: true,
          stripeInvoiceId: true,
          amountDue: true,
          amountPaid: true,
          currency: true,
          status: true,
          hostedInvoiceUrl: true,
          invoicePdfUrl: true,
          issuedAt: true,
          paidAt: true,
        },
      }),
      this.prisma.billingInvoice.count({ where }),
    ]);

    return {
      items,
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    };
  }

  private static readonly GRACE_PERIOD_DAYS = Number(process.env.BILLING_GRACE_PERIOD_DAYS ?? 3);

  async getBusinessPlan(businessId: string): Promise<BusinessPlan> {
    // 1. ACTIVE or TRIALING → always PAID
    const activeSubscription = await this.prisma.billingSubscription.findFirst({
      where: {
        businessId,
        status: { in: ['ACTIVE', 'TRIALING'] },
      },
      select: { id: true },
    });

    if (activeSubscription) return BusinessPlan.PAID;

    // 2. PAST_DUE → PAID only within grace period
    const pastDueSubscription = await this.prisma.billingSubscription.findFirst({
      where: {
        businessId,
        status: 'PAST_DUE',
      },
      select: { currentPeriodEndAt: true },
    });

    if (pastDueSubscription && this.isInGracePeriod(pastDueSubscription.currentPeriodEndAt)) {
      return BusinessPlan.PAID;
    }

    return BusinessPlan.FREE;
  }

  isInGracePeriod(currentPeriodEndAt: Date): boolean {
    const graceDeadline = new Date(currentPeriodEndAt);
    graceDeadline.setDate(graceDeadline.getDate() + BillingService.GRACE_PERIOD_DAYS);
    return new Date() < graceDeadline;
  }
}

export enum BusinessPlan {
  FREE = 'FREE',
  PAID = 'PAID',
}
