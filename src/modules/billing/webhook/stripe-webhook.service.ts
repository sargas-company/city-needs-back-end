import { Injectable, Logger } from '@nestjs/common';
import Stripe from 'stripe';

import { PrismaService } from '../../../prisma/prisma.service';
import { WebhookProcessorRouter } from '../processors/webhook-processor.router';

@Injectable()
export class StripeWebhookService {
  private readonly logger = new Logger(StripeWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly router: WebhookProcessorRouter,
  ) {}

  async handleEvent(event: Stripe.Event): Promise<void> {
    const record = await this.prisma.stripeWebhookEvent.upsert({
      where: { stripeEventId: event.id },
      update: {},
      create: {
        stripeEventId: event.id,
        type: event.type,
        payload: event as any,
        processed: false,
      },
    });

    if (record.processed) {
      this.logger.log(`Event ${event.id} already processed, skipping`);
      return;
    }

    await this.router.process(event);

    await this.prisma.stripeWebhookEvent.update({
      where: { id: record.id },
      data: {
        processed: true,
        processedAt: new Date(),
      },
    });
  }
}
