import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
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
      description:
        'Follows the Business if not already following, unfollows if already following. ' +
        'Optionally pass source and reelId to attribute the follow to a specific reel.',
    }),
    ApiParam({
      name: 'id',
      description: 'Business ID',
      example: '550e8400-e29b-41d4-a716-446655440000',
    }),
    ApiBody({
      required: false,
      schema: {
        type: 'object',
        properties: {
          source: {
            type: 'string',
            enum: ['REEL', 'PROFILE', 'SEARCH', 'OTHER'],
            example: 'REEL',
            description: 'Where the follow action originated',
          },
          reelId: {
            type: 'string',
            format: 'uuid',
            example: '550e8400-e29b-41d4-a716-446655440000',
            description: 'Required when source is REEL',
          },
        },
      },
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
    ApiBadRequestResponse({
      description:
        'Business is not active / reelId required when source is REEL / source must be REEL when reelId provided / Reel does not belong to this business',
    }),
  );
}
