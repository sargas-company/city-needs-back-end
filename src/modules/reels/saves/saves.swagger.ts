import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

export function SwaggerToggleSave() {
  return applyDecorators(
    ApiOperation({
      summary: 'Toggle save on a Reel',
      description: 'Saves the Reel if not already saved, unsaves if already saved.',
    }),
    ApiParam({
      name: 'id',
      description: 'Reel ID',
      example: 'uuid',
    }),
    ApiOkResponse({
      description: 'Save toggled successfully',
      schema: {
        example: {
          code: 200,
          data: {
            saved: true,
            savesCount: 3,
          },
          message: 'Reel saved',
        },
      },
    }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiNotFoundResponse({ description: 'Reel not found' }),
    ApiBadRequestResponse({ description: 'Reel is not available or business is not active' }),
  );
}
