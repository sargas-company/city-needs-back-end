import { Injectable, Logger } from '@nestjs/common';
import Stripe from 'stripe';

import { PrismaService } from '../../../prisma/prisma.service';
import { BillingLimitsService } from '../services/billing-limits.service';

@Injectable()
export class SubscriptionProcessor {
  private readonly logger = new Logger(SubscriptionProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billingLimitsService: BillingLimitsService,
  ) {}

  async handle(event: Stripe.Event) {
    const sub = event.data.object as Stripe.Subscription;

    const stripeCustomerId = sub.customer as string;
    if (!stripeCustomerId) {
      return;
    }

    const billingCustomer = await this.prisma.billingCustomer.findUnique({
      where: { stripeCustomerId },
    });

    if (!billingCustomer) {
      return;
    }

    const businessId = billingCustomer.businessId;

    const item = sub.items.data[0];
    if (!item) {
      return;
    }

    const periodStart = item.current_period_start;
    const periodEnd = item.current_period_end;

    if (!periodStart || !periodEnd) {
      return;
    }

    const price = item.price;
    if (!price) {
      return;
    }

    const billingPrice = await this.prisma.billingPrice.findUnique({
      where: { stripePriceId: price.id },
    });

    if (!billingPrice) {
      return;
    }

    await this.prisma.billingSubscription.upsert({
      where: {
        stripeSubscriptionId: sub.id,
      },
      update: {
        status: sub.status.toUpperCase() as any,
        currentPeriodStartAt: new Date(periodStart * 1000),
        currentPeriodEndAt: new Date(periodEnd * 1000),
        cancelAtPeriodEnd: sub.cancel_at_period_end,
      },
      create: {
        businessId,
        stripeSubscriptionId: sub.id,
        stripeCustomerId,
        priceId: billingPrice.id,
        status: sub.status.toUpperCase() as any,
        currentPeriodStartAt: new Date(periodStart * 1000),
        currentPeriodEndAt: new Date(periodEnd * 1000),
        cancelAtPeriodEnd: sub.cancel_at_period_end,
      },
    });

    try {
      await this.billingLimitsService.enforcePlanLimits(businessId);
    } catch (err) {
      this.logger.error(
        `Failed to enforce plan limits for business ${businessId}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
  }
}
