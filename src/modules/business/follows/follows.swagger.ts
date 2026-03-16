import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

export function SwaggerToggleFollow() {
  return applyDecorators(
    ApiOperation({
      summary: 'Toggle follow on a Business',
      description: 'Follows the Business if not already following, unfollows if already following.',
    }),
    ApiParam({
      name: 'id',
      description: 'Business ID',
      example: 'uuid',
    }),
    ApiOkResponse({
      description: 'Follow toggled successfully',
      schema: {
        example: {
          code: 200,
          data: {
            followed: true,
          },
          message: 'Business followed',
        },
      },
    }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiNotFoundResponse({ description: 'Business not found' }),
    ApiBadRequestResponse({ description: 'Business is not active' }),
  );
}
