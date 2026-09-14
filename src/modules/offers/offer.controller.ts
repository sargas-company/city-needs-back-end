import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { User, UserRole } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { EffectiveRole } from 'src/common/decorators/effective-role.decorator';
import { Roles } from 'src/common/decorators/roles.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { successResponse } from 'src/common/utils/response.util';

import { CreateOfferDto } from './dto/create-offer.dto';
import { GetMyOffersQueryDto } from './dto/get-my-offers-query.dto';
import { OfferService } from './offer.service';
import {
  SwaggerAcceptOffer,
  SwaggerCancelOffer,
  SwaggerCreateOffer,
  SwaggerGetMyOffers,
  SwaggerGetOfferById,
  SwaggerRejectOffer,
} from './offer.swagger';

@ApiTags('Offers')
@UseGuards(DbUserAuthGuard, RolesGuard)
@Roles(UserRole.BUSINESS_OWNER)
@Controller('offers')
export class OfferController {
  constructor(private readonly offerService: OfferService) {}

  @Post()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @SwaggerCreateOffer()
  async create(@CurrentUser() user: User, @Body() dto: CreateOfferDto) {
    const offer = await this.offerService.createOffer(user.id, dto);
    return successResponse({ data: offer }, 201);
  }

  @Get('me')
  @SwaggerGetMyOffers()
  async getMyOffers(@CurrentUser() user: User, @Query() query: GetMyOffersQueryDto) {
    const result = await this.offerService.getMyOffers(user.id, query);
    return successResponse(result);
  }

  @Get(':id')
  @Roles(UserRole.END_USER, UserRole.BUSINESS_OWNER)
  @SwaggerGetOfferById()
  async getById(
    @CurrentUser() user: User,
    @EffectiveRole() effectiveRole: UserRole,
    @Param('id', new ParseUUIDPipe()) offerId: string,
  ) {
    // A business owner in user mode is the need's author here, so they must be matched against
    // `offer.need.userId` like any customer — not against the offering business.
    const offer = await this.offerService.getOfferById(user.id, effectiveRole, offerId);
    return successResponse({ data: offer });
  }

  @Post(':id/cancel')
  @SwaggerCancelOffer()
  async cancel(@CurrentUser() user: User, @Param('id', new ParseUUIDPipe()) offerId: string) {
    const offer = await this.offerService.cancelOffer(user.id, offerId);
    return successResponse({ data: offer });
  }

  @Post(':id/reject')
  @Roles(UserRole.END_USER)
  @SwaggerRejectOffer()
  async reject(@CurrentUser() user: User, @Param('id', new ParseUUIDPipe()) offerId: string) {
    const offer = await this.offerService.rejectOffer(user.id, offerId);
    return successResponse({ data: offer });
  }

  // END_USER route — overrides class-level BUSINESS_OWNER role
  @Post(':id/accept')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Roles(UserRole.END_USER)
  @SwaggerAcceptOffer()
  async accept(@CurrentUser() user: User, @Param('id', new ParseUUIDPipe()) offerId: string) {
    const offer = await this.offerService.acceptOffer(user.id, offerId);
    return successResponse({ data: offer });
  }
}
