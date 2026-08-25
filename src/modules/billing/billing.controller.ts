import { Controller, Get, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User } from '@prisma/client';
import { Response } from 'express';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { Public } from 'src/common/decorators/public.decorator';
import { StrictAuth } from 'src/common/decorators/strict-auth.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { BillingService } from './billing.service';
import {
  SwaggerBillingCancelSubscription,
  SwaggerBillingInvoices,
  SwaggerBillingPrices,
  SwaggerBillingProducts,
  SwaggerBillingResumeSubscription,
} from './billing.swagger';
import { BillingInvoicesQueryDto } from './dto/billing-invoices-query.dto';
import { BillingPricesQueryDto } from './dto/billing-prices-request.dto';

@Controller('billing')
@UseGuards(DbUserAuthGuard)
export class BillingController {
  constructor(
    private readonly billingService: BillingService,
    private readonly config: ConfigService,
  ) {}

  @Get('success')
  @Public()
  billingSuccess(@Res() res: Response) {
    const scheme = this.config.get<string>('MOBILE_APP_SCHEME', 'cityneedsfrontend');
    return res.redirect(`${scheme}://billing/success`);
  }

  @Get('cancel')
  @Public()
  billingCancel(@Res() res: Response) {
    const scheme = this.config.get<string>('MOBILE_APP_SCHEME', 'cityneedsfrontend');
    return res.redirect(`${scheme}://billing/cancel`);
  }

  @Get('products')
  @SwaggerBillingProducts()
  getProducts() {
    return this.billingService.getProducts();
  }

  @Get('prices')
  @SwaggerBillingPrices()
  getPrices(@Query() query: BillingPricesQueryDto) {
    return this.billingService.getPrices(query.productId);
  }

  @Get('invoices')
  @SwaggerBillingInvoices()
  async getInvoices(@CurrentUser() user: User, @Query() query: BillingInvoicesQueryDto) {
    const result = await this.billingService.getInvoices(user, query.page ?? 1, query.limit ?? 10);
    return successResponse(result);
  }

  @Post('subscription/cancel')
  @StrictAuth()
  @SwaggerBillingCancelSubscription()
  async cancel(@CurrentUser() user: User) {
    const result = await this.billingService.cancelAtPeriodEnd(user);

    return successResponse({
      status: 'CANCEL_AT_PERIOD_END',
      currentPeriodEndAt: result.currentPeriodEndAt,
    });
  }

  @Post('subscription/resume')
  @StrictAuth()
  @SwaggerBillingResumeSubscription()
  async resume(@CurrentUser() user: User) {
    const result = await this.billingService.resumeSubscription(user);

    return successResponse({
      status: 'ACTIVE',
      cancelAtPeriodEnd: false,
      currentPeriodEndAt: result.currentPeriodEndAt,
    });
  }
}
