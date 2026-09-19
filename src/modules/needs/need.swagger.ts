import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { NeedStatus } from '@prisma/client';

import {
  NearbyNeedListResponseDto,
  NeedFeedbackResponseDto,
  NeedListResponseDto,
  NeedResponseDto,
  NeedReviewDismissResponseDto,
  NeedStatusChangeResponseDto,
} from './dto/need-response.dto';

const COMMON = [
  ApiBearerAuth(),
  ApiUnauthorizedResponse({ description: 'Unauthorized' }),
  ApiForbiddenResponse({ description: 'Only END_USER can access needs' }),
];

export function SwaggerCreateNeed() {
  return applyDecorators(
    ...COMMON,
    ApiOperation({ summary: 'Create a need' }),
    ApiCreatedResponse({ description: 'Need created', type: NeedResponseDto }),
    ApiBadRequestResponse({ description: 'Invalid input or open needs limit reached (max 5)' }),
  );
}

export function SwaggerGetMyNeeds() {
  return applyDecorators(
    ...COMMON,
    ApiOperation({ summary: 'Get my needs (cursor pagination)' }),
    ApiQuery({
      name: 'status',
      required: false,
      enum: NeedStatus,
      isArray: true,
      style: 'form',
      explode: false,
      description:
        'Filter by status. Accepts a comma-separated list (e.g. OPEN,MATCHED,BUSINESS_RESPONDED) ' +
        'or a single value.',
      example: 'OPEN,MATCHED,BUSINESS_RESPONDED',
    }),
    ApiQuery({
      name: 'cursor',
      required: false,
      description: 'Opaque cursor from meta.nextCursor',
    }),
    ApiQuery({
      name: 'limit',
      required: false,
      description: 'Items per page (1–50, default 10)',
      example: 10,
    }),
    ApiOkResponse({ description: 'Paginated list of needs', type: NeedListResponseDto }),
  );
}

export function SwaggerGetNeedById() {
  return applyDecorators(
    ...COMMON,
    ApiOperation({ summary: 'Get need by ID' }),
    ApiParam({
      name: 'id',
      description: 'Need ID',
      example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    }),
    ApiOkResponse({ description: 'Need details', type: NeedResponseDto }),
    ApiNotFoundResponse({ description: 'Need not found' }),
  );
}

export function SwaggerGetNearbyNeeds() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiForbiddenResponse({ description: 'Only BUSINESS_OWNER can access nearby needs' }),
    ApiOperation({ summary: 'Get nearby open needs matching business category (within 20km)' }),
    ApiQuery({
      name: 'cursor',
      required: false,
      description: 'Opaque cursor from meta.nextCursor',
    }),
    ApiQuery({
      name: 'limit',
      required: false,
      description: 'Items per page (1–50, default 10)',
      example: 10,
    }),
    ApiOkResponse({
      description: 'Paginated list of nearby needs',
      type: NearbyNeedListResponseDto,
    }),
    ApiBadRequestResponse({ description: 'Business location is not set' }),
    ApiNotFoundResponse({ description: 'Business not found' }),
  );
}

export function SwaggerCancelNeed() {
  return applyDecorators(
    ...COMMON,
    ApiOperation({ summary: 'Cancel a need' }),
    ApiParam({
      name: 'id',
      description: 'Need ID',
      example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    }),
    ApiOkResponse({ description: 'Need cancelled', type: NeedStatusChangeResponseDto }),
    ApiNotFoundResponse({ description: 'Need not found' }),
    ApiForbiddenResponse({ description: 'Not owner of this need' }),
    ApiBadRequestResponse({ description: 'Need is not open' }),
  );
}

export function SwaggerSubmitNeedFeedback() {
  return applyDecorators(
    ...COMMON,
    ApiOperation({ summary: 'Submit feedback / outcome survey for a need' }),
    ApiParam({
      name: 'id',
      description: 'Need ID',
      example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    }),
    ApiCreatedResponse({
      description: 'Feedback submitted successfully',
      type: NeedFeedbackResponseDto,
    }),
    ApiNotFoundResponse({ description: 'Need not found' }),
    ApiForbiddenResponse({ description: 'Not owner of this need' }),
    ApiBadRequestResponse({ description: 'Invalid input or hiredBusinessId' }),
  );
}

export function SwaggerCompleteNeed() {
  return applyDecorators(
    ...COMMON,
    ApiOperation({
      summary: 'Mark a need as completed',
      description:
        'Only a need in IN_PROGRESS can be completed. Repeating the call on an already ' +
        'COMPLETED need succeeds without changing anything.',
    }),
    ApiParam({
      name: 'id',
      description: 'Need ID',
      example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    }),
    ApiOkResponse({ description: 'Need completed', type: NeedStatusChangeResponseDto }),
    ApiNotFoundResponse({ description: 'Need not found' }),
    ApiBadRequestResponse({ description: 'Need is not in progress' }),
  );
}

export function SwaggerGetPendingReviewNeed() {
  return applyDecorators(
    ...COMMON,
    ApiOperation({
      summary: 'Get the need to prompt a review for',
      description:
        'The earliest COMPLETED need with an accepted offer that has no review and whose review ' +
        'prompt was not dismissed. `data` is null when there is nothing to prompt for.',
    }),
    ApiOkResponse({ description: 'Need awaiting a review, or null', type: NeedResponseDto }),
  );
}

export function SwaggerDismissReviewPrompt() {
  return applyDecorators(
    ...COMMON,
    ApiOperation({
      summary: 'Stop prompting for a review of a need',
      description:
        'Permanently stops the review popup and reminders for this need. The need can still be ' +
        'reviewed from its details. Repeating the call keeps the first dismissal time.',
    }),
    ApiParam({
      name: 'id',
      description: 'Need ID',
      example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    }),
    ApiOkResponse({ description: 'Review prompt dismissed', type: NeedReviewDismissResponseDto }),
    ApiNotFoundResponse({ description: 'Need not found' }),
    ApiBadRequestResponse({ description: 'Need is not completed' }),
  );
}
