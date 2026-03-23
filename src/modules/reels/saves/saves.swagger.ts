import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

export function SwaggerGetSavedReels() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get saved reels',
      description: 'Returns a paginated list of reels saved by the current user.',
    }),
    ApiQuery({
      name: 'cursor',
      required: false,
      description: 'Opaque cursor for pagination',
    }),
    ApiQuery({
      name: 'limit',
      required: false,
      description: 'Number of items to return (1-20)',
      example: 10,
    }),
    ApiOkResponse({
      description: 'List of saved reels',
      schema: {
        example: {
          code: 200,
          data: {
            items: [
              {
                id: 'uuid',
                videoUrl: 'https://cdn.example.com/video.mp4',
                thumbnailUrl: 'https://cdn.example.com/thumbnail.jpg',
                createdAt: '2026-01-29T14:00:00.000Z',
                likesCount: 42,
                savesCount: 10,
                likedByCurrentUser: false,
                savedByCurrentUser: true,
                business: {
                  id: 'uuid',
                  name: 'Best Grooming Studio',
                  categoryId: 'uuid',
                  ratingAvg: 4.5,
                  ratingCount: 127,
                  logoUrl: 'https://cdn.example.com/logo.png',
                  address: {
                    countryCode: 'CA',
                    city: 'Regina',
                    state: 'SK',
                  },
                  followersCount: 500,
                  followedBusiness: true,
                },
              },
            ],
            nextCursor: 'opaque-cursor',
            hasNextPage: true,
          },
        },
      },
    }),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
  );
}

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
