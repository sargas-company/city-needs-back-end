import { Injectable, Logger } from '@nestjs/common';
import Stripe from 'stripe';

import { PrismaService } from '../../../prisma/prisma.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class CustomerProcessor {
  private readonly logger = new Logger(CustomerProcessor.name);

  constructor(private readonly prisma: PrismaService) {}

  async handle(event: Stripe.Event) {
    const customer = event.data.object as Stripe.Customer;
    const businessId = customer.metadata?.businessId;

    if (!businessId) {
      this.logger.warn(`Customer ${customer.id}: missing businessId in metadata`);
      return;
    }

    if (!UUID_REGEX.test(businessId)) {
      this.logger.warn(`Customer ${customer.id}: invalid businessId format "${businessId}"`);
      return;
    }

    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { id: true },
    });

    if (!business) {
      this.logger.warn(`Customer ${customer.id}: business ${businessId} not found`);
      return;
    }

    await this.prisma.billingCustomer.upsert({
      where: { stripeCustomerId: customer.id },
      update: {},
      create: {
        stripeCustomerId: customer.id,
        businessId,
      },
    });

    this.logger.log(`Customer ${customer.id} linked to business ${businessId}`);
  }
}
