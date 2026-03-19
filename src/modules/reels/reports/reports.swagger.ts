import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

export function SwaggerReportReel() {
  return applyDecorators(
    ApiOperation({
      summary: 'Report a Reel',
      description: 'Reports the Reel. Returns alreadyReported if the user has already reported it.',
    }),
    ApiParam({
      name: 'id',
      description: 'Reel ID',
      example: 'uuid',
    }),
    ApiOkResponse({
      description: 'Reel reported successfully or already reported',
      schema: {
        example: {
          code: 200,
          data: {
            reported: true,
          },
          message: 'Reel reported',
        },
      },
    }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
    ApiNotFoundResponse({ description: 'Reel not found' }),
    ApiBadRequestResponse({ description: 'Reel is not available or business is not active' }),
  );
}
