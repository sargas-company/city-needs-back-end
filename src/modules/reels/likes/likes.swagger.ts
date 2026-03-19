import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

export function SwaggerToggleLike() {
  return applyDecorators(
    ApiOperation({
      summary: 'Toggle like on a Reel',
      description: 'Likes the Reel if not already liked, unlikes if already liked.',
    }),
    ApiParam({
      name: 'id',
      description: 'Reel ID',
      example: 'uuid',
    }),
    ApiOkResponse({
      description: 'Like toggled successfully',
      schema: {
        example: {
          code: 200,
          data: {
            liked: true,
            likesCount: 5,
          },
          message: 'Reel liked',
        },
      },
    }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiNotFoundResponse({ description: 'Reel not found' }),
    ApiBadRequestResponse({ description: 'Reel is not available or business is not active' }),
  );
}
