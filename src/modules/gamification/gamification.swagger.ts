import { applyDecorators } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { UserStatusResponseDto } from './dto/user-status-response.dto';

export function SwaggerGetMyGamificationStatus() {
  return applyDecorators(
    ApiOperation({ summary: 'Get current user gamification status' }),
    ApiOkResponse({ type: UserStatusResponseDto }),
    ApiUnauthorizedResponse({ description: 'User is not authenticated' }),
  );
}

export function SwaggerGetMyPointHistory() {
  return applyDecorators(
    ApiOperation({ summary: 'Get current user point history (cursor pagination)' }),
    ApiOkResponse({ description: 'Paginated list of gamification transactions' }),
    ApiUnauthorizedResponse({ description: 'User is not authenticated' }),
  );
}

export function SwaggerProcessGamificationEvent() {
  return applyDecorators(
    ApiOperation({ summary: 'Enqueue a gamification event (admin only)' }),
    ApiCreatedResponse({ description: 'Event enqueued successfully' }),
    ApiUnauthorizedResponse({ description: 'User is not authenticated' }),
    ApiForbiddenResponse({ description: 'Admin role required' }),
  );
}
