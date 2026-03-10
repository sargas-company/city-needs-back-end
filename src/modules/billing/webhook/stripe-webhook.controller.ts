import { BadRequestException, Controller, Logger, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import Stripe from 'stripe';

import { StripeWebhookService } from './stripe-webhook.service';

@Controller('billing/stripe')
export class StripeWebhookController {
  private readonly logger = new Logger(StripeWebhookController.name);

  constructor(
    private readonly webhookService: StripeWebhookService,
    private readonly stripe: Stripe,
  ) {}

  @Post('webhook')
  async handle(@Req() req: Request & { rawBody: Buffer }) {
    const signature = req.headers['stripe-signature'];

    if (!signature) {
      throw new BadRequestException('Missing stripe-signature header');
    }

    let event: Stripe.Event;

    try {
      event = this.stripe.webhooks.constructEvent(
        req.rawBody,
        signature as string,
        process.env.STRIPE_WEBHOOK_SECRET!,
      );
    } catch (error) {
      this.logger.warn(
        `Webhook signature verification failed: ${error instanceof Error ? error.message : error}`,
      );
      throw new BadRequestException('Invalid webhook signature');
    }

    await this.webhookService.handleEvent(event);

    return { received: true };
  }
}
