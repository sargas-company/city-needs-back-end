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

import { CreateNeedDto } from './dto/create-need.dto';
import { GetMyNeedsQueryDto } from './dto/get-my-needs-query.dto';
import { GetNearbyNeedsQueryDto } from './dto/get-nearby-needs-query.dto';
import { SubmitNeedFeedbackDto } from './dto/submit-need-feedback.dto';
import { RecordBusinessNeedResponseDto } from './dto/record-business-need-response.dto';
import { NeedService } from './need.service';
import {
  SwaggerCancelNeed,
  SwaggerCompleteNeed,
  SwaggerCreateNeed,
  SwaggerDismissReviewPrompt,
  SwaggerGetMyNeeds,
  SwaggerGetNearbyNeeds,
  SwaggerGetNeedById,
  SwaggerGetPendingReviewNeed,
  SwaggerSubmitNeedFeedback,
} from './need.swagger';
import { GetOffersByNeedQueryDto } from '../offers/dto/get-offers-by-need-query.dto';
import { OfferService } from '../offers/offer.service';
import { SwaggerGetOffersByNeed } from '../offers/offer.swagger';

@ApiTags('Needs')
@UseGuards(DbUserAuthGuard, RolesGuard)
@Roles(UserRole.END_USER)
@Controller('needs')
export class NeedController {
  constructor(
    private readonly needService: NeedService,
    private readonly offerService: OfferService,
  ) {}

  @Post()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @SwaggerCreateNeed()
  async create(@CurrentUser() user: User, @Body() dto: CreateNeedDto) {
    const need = await this.needService.createNeed(user.id, dto);
    return successResponse({ data: need }, 201);
  }

  @Get()
  @SwaggerGetMyNeeds()
  async getMyNeeds(@CurrentUser() user: User, @Query() query: GetMyNeedsQueryDto) {
    const result = await this.needService.getMyNeeds(user.id, query);
    return successResponse(result);
  }

  @Get('nearby')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Roles(UserRole.BUSINESS_OWNER)
  @SwaggerGetNearbyNeeds()
  async getNearby(@CurrentUser() user: User, @Query() query: GetNearbyNeedsQueryDto) {
    const result = await this.needService.getNearbyNeeds(user.id, query);
    return successResponse(result);
  }

  // Declared before `:id` so the literal segment is not parsed as a need id.
  @Get('pending-review')
  @SwaggerGetPendingReviewNeed()
  async getPendingReview(@CurrentUser() user: User) {
    const need = await this.needService.getPendingReviewNeed(user.id);
    return successResponse({ data: need });
  }

  @Get(':id')
  @Roles(UserRole.END_USER, UserRole.BUSINESS_OWNER)
  @SwaggerGetNeedById()
  async getById(
    @CurrentUser() user: User,
    @EffectiveRole() effectiveRole: UserRole,
    @Param('id', new ParseUUIDPipe()) needId: string,
  ) {
    // Effective role, not `user.role`: a business owner in user mode is looking at their own
    // need and must get the author's view, not the marketplace one.
    const need = await this.needService.getNeedById(user.id, effectiveRole, needId);
    return successResponse({ data: need });
  }

  @Post(':id/business-response')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Roles(UserRole.BUSINESS_OWNER)
  async recordBusinessResponse(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe()) needId: string,
    @Body() dto: RecordBusinessNeedResponseDto,
  ) {
    const result = await this.needService.recordBusinessResponse(user.id, needId, dto);
    return successResponse({ data: result });
  }

  @Post(':id/cancel')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @SwaggerCancelNeed()
  async cancel(@CurrentUser() user: User, @Param('id', new ParseUUIDPipe()) needId: string) {
    const result = await this.needService.cancelNeed(user.id, needId);
    return successResponse({ data: result });
  }

  @Post(':id/feedback')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @SwaggerSubmitNeedFeedback()
  async submitFeedback(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe()) needId: string,
    @Body() dto: SubmitNeedFeedbackDto,
  ) {
    const result = await this.needService.submitFeedback(user.id, needId, dto);
    return successResponse({ data: result }, 201);
  }

  @Post(':id/complete')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @SwaggerCompleteNeed()
  async complete(@CurrentUser() user: User, @Param('id', new ParseUUIDPipe()) needId: string) {
    const result = await this.needService.completeNeed(user.id, needId);
    return successResponse({ data: result });
  }

  @Post(':id/review-dismiss')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @SwaggerDismissReviewPrompt()
  async dismissReviewPrompt(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe()) needId: string,
  ) {
    const result = await this.needService.dismissReviewPrompt(user.id, needId);
    return successResponse({ data: result });
  }

  @Get(':id/offers')
  @SwaggerGetOffersByNeed()
  async getOffers(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe()) needId: string,
    @Query() query: GetOffersByNeedQueryDto,
  ) {
    const result = await this.offerService.getOffersForNeed(user.id, needId, query);
    return successResponse(result);
  }
}
