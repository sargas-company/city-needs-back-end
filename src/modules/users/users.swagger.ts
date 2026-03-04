import { applyDecorators } from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiBadRequestResponse,
  ApiUnauthorizedResponse,
  ApiOperation,
} from '@nestjs/swagger';

export function SwaggerDeleteMe() {
  return applyDecorators(
    ApiOperation({
      summary: 'Delete current user account',
      description:
        'Permanently deletes the authenticated user and all associated data ' +
        '(business, subscriptions, files, bookings, etc.). ' +
        'Requires recent authentication — the Firebase ID token must have auth_time within the last 5 minutes. ' +
        'Client should call reauthenticateWithCredential before this request.',
    }),
    ApiNoContentResponse({
      description: 'Account deleted successfully',
    }),
    ApiUnauthorizedResponse({
      description: 'Invalid or missing Firebase ID token',
    }),
    ApiForbiddenResponse({
      description: 'Token is older than 5 minutes — recent authentication required',
    }),
    ApiNotFoundResponse({
      description: 'User not found',
    }),
    ApiBadRequestResponse({
      description: 'Failed to cancel subscription, delete billing account, or delete Firebase user',
    }),
  );
}
