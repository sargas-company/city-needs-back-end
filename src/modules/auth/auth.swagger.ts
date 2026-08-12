// src/modules/auth/auth.swagger.ts
import { applyDecorators } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiTags,
} from '@nestjs/swagger';

import { AuthMeSwaggerResponseDto } from './dto/auth-me-swagger-response.dto';
import { AuthSyncSwaggerResponseDto } from './dto/auth-sync-swagger-response.dto';
import { CheckAvailabilitySwaggerResponseDto } from './dto/check-availability-swagger-response.dto';

export function SwaggerAuthSync() {
  return applyDecorators(
    ApiTags('Auth'),
    ApiOkResponse({
      description: 'Syncs Firebase user with database and returns DB user',
      type: AuthSyncSwaggerResponseDto,
    }),
    ApiUnauthorizedResponse({
      description: 'Invalid or missing Firebase ID token',
    }),
  );
}

export function SwaggerCheckAvailability() {
  return applyDecorators(
    ApiTags('Auth'),
    ApiOperation({
      summary: 'Checks whether an email/phone can be used for sign-up',
      description:
        'Public, called before the Firebase account is created. Email availability accounts for ' +
        'Firebase accounts that have no row in the database. Rate limited to 10 requests per minute.',
    }),
    ApiOkResponse({
      description: 'Availability of the provided email and phone',
      type: CheckAvailabilitySwaggerResponseDto,
    }),
    ApiTooManyRequestsResponse({
      description: 'Rate limit exceeded',
    }),
  );
}

export function SwaggerAuthMe() {
  return applyDecorators(
    ApiTags('Auth'),
    ApiOkResponse({
      description: 'Returns current authenticated DB user',
      type: AuthMeSwaggerResponseDto,
    }),
    ApiUnauthorizedResponse({
      description: 'Invalid or missing Firebase ID token, or user not synced',
    }),
  );
}

export function SwaggerChangePassword() {
  return applyDecorators(
    ApiTags('Auth'),
    ApiOkResponse({
      description:
        'Returns text with confirmation, that password change notification was sent successfully',
    }),
    ApiUnauthorizedResponse({
      description: 'Invalid or missing Firebase ID token',
    }),
  );
}
