import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { OfferStatus } from '@prisma/client';

import {
  AcceptOfferResponseDto,
  CancelOfferResponseDto,
  OfferResponseDto,
  RejectOfferResponseDto,
} from './dto/offer-response.dto';
import { OfferWithBusinessListDto } from './dto/offer-with-business.dto';
import { OfferWithNeedListDto } from './dto/offer-with-need.dto';

const BUSINESS_COMMON = [
  ApiBearerAuth(),
  ApiUnauthorizedResponse({ description: 'Unauthorized' }),
  ApiForbiddenResponse({ description: 'Only BUSINESS_OWNER can manage offers' }),
];

export function SwaggerCreateOffer() {
  return applyDecorators(
    ...BUSINESS_COMMON,
    ApiOperation({ summary: 'Submit an offer for a need' }),
    ApiCreatedResponse({ description: 'Offer submitted', type: OfferResponseDto }),
    ApiForbiddenResponse({
      description:
        'Only BUSINESS_OWNER can manage offers; the need is the caller’s own; or the need is ' +
        'unavailable to this business — errorCode NEED_UNAVAILABLE with `reason` ' +
        '(EXPIRED, OUT_OF_SERVICE_AREA, SERVICE_MISMATCH) and a ready-to-render `message`',
    }),
    ApiNotFoundResponse({ description: 'Need not found' }),
    ApiConflictResponse({ description: 'Already have an active offer for this need' }),
  );
}

export function SwaggerGetMyOffers() {
  return applyDecorators(
    ...BUSINESS_COMMON,
    ApiOperation({ summary: 'Get my offers (cursor pagination)' }),
    ApiQuery({ name: 'status', required: false, enum: OfferStatus }),
    ApiQuery({
      name: 'cursor',
      required: false,
      description: 'Opaque cursor from meta.nextCursor',
    }),
    ApiQuery({ name: 'limit', required: false, example: 10 }),
    ApiOkResponse({ description: 'Paginated list of business offers', type: OfferWithNeedListDto }),
  );
}

export function SwaggerGetOfferById() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiOperation({ summary: 'Get offer by ID (owner of need or business that submitted)' }),
    ApiParam({ name: 'id', description: 'Offer ID' }),
    ApiOkResponse({ description: 'Offer details', type: OfferResponseDto }),
    ApiNotFoundResponse({ description: 'Offer not found' }),
    ApiForbiddenResponse({ description: 'Not the need owner or offer owner' }),
  );
}

export function SwaggerCancelOffer() {
  return applyDecorators(
    ...BUSINESS_COMMON,
    ApiOperation({ summary: 'Cancel an active offer' }),
    ApiParam({ name: 'id', description: 'Offer ID' }),
    ApiOkResponse({ description: 'Offer cancelled', type: CancelOfferResponseDto }),
    ApiNotFoundResponse({ description: 'Offer not found' }),
    ApiBadRequestResponse({ description: 'Offer is not active' }),
  );
}

export function SwaggerRejectOffer() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'Only END_USER (need owner) can reject offers' }),
    ApiOperation({ summary: 'Reject an active offer (need owner only)' }),
    ApiParam({ name: 'id', description: 'Offer ID' }),
    ApiOkResponse({ description: 'Offer rejected', type: RejectOfferResponseDto }),
    ApiNotFoundResponse({ description: 'Offer not found' }),
    ApiBadRequestResponse({ description: 'Offer is not active' }),
  );
}

export function SwaggerAcceptOffer() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'Need belongs to another user' }),
    ApiOperation({ summary: 'Accept an offer (need owner only)' }),
    ApiParam({ name: 'id', description: 'Offer ID' }),
    ApiOkResponse({ description: 'Offer accepted', type: AcceptOfferResponseDto }),
    ApiNotFoundResponse({ description: 'Offer or Need not found' }),
    ApiBadRequestResponse({ description: 'Need is not OPEN or Offer is not ACTIVE' }),
    ApiConflictResponse({ description: 'Race condition: need already has an accepted offer' }),
  );
}

export function SwaggerGetOffersByNeed() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'Need belongs to another user' }),
    ApiOperation({
      summary: 'Get offers for a need',
      description:
        'Ordered premium first, then by distance bucket (<=10 / <=50 / <=200 / beyond km), ' +
        'then by ascending price. Businesses without a location rank in the last bucket.',
    }),
    ApiParam({ name: 'id', description: 'Need ID' }),
    ApiQuery({ name: 'status', required: false, enum: OfferStatus }),
    ApiQuery({
      name: 'cursor',
      required: false,
      description: 'Opaque cursor from meta.nextCursor',
    }),
    ApiQuery({ name: 'limit', required: false, example: 10 }),
    ApiOkResponse({
      description: 'Paginated list of offers with business info',
      type: OfferWithBusinessListDto,
    }),
    ApiNotFoundResponse({ description: 'Need not found' }),
  );
}
