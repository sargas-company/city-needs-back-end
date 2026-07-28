// src/modules/reels/public/reels-public.swagger.ts

import { applyDecorators } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';

export function SwaggerPublicReels() {
  return applyDecorators(
    ApiTags('Reels'),
    ApiOperation({
      summary: 'Get public reels feed',
      description:
        'Returns public reels feed for authenticated users with cursor pagination. ' +
        'Supports search by business name and filtering by business category.',
    }),

    ApiQuery({
      name: 'cursor',
      required: false,
      description: 'Opaque cursor for pagination',
      example: 'eyJjcmVhdGVkQXQiOiIyMDI2LTAxLTI5VDE0OjAwOjAwLjAwMFoiLCJpZCI6IjEyMyJ9',
    }),

    ApiQuery({
      name: 'limit',
      required: false,
      description: 'Number of items to return',
      example: 10,
    }),

    ApiQuery({
      name: 'search',
      required: false,
      description: 'Search reels by business name',
      example: 'Grooming',
    }),

    ApiQuery({
      name: 'categoryId',
      required: false,
      description: 'Filter reels by business category',
      example: 'uuid',
    }),

    ApiOkResponse({
      description: 'Public reels feed',
      schema: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', example: 'uuid' },
                videoUrl: {
                  type: 'string',
                  example: 'https://cdn.example.com/public/business/{id}/reels/video.mp4',
                },
                createdAt: {
                  type: 'string',
                  format: 'date-time',
                  example: '2026-01-29T14:00:00.000Z',
                },
                business: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', example: 'uuid' },
                    name: { type: 'string', example: 'Best Grooming Studio' },
                    categoryId: { type: 'string', example: 'uuid' },
                    ratingAvg: { type: 'number', example: 4.5 },
                    ratingCount: { type: 'number', example: 127 },
                    logoUrl: {
                      type: 'string',
                      nullable: true,
                      example: 'https://cdn.example.com/public/business/{id}/logo/logo.png',
                    },
                    address: {
                      type: 'object',
                      nullable: true,
                      properties: {
                        countryCode: { type: 'string', example: 'CA' },
                        city: { type: 'string', example: 'Regina' },
                        state: { type: 'string', example: 'SK' },
                        addressLine1: { type: 'string', example: '123 Main St' },
                        addressLine2: { type: 'string', nullable: true, example: 'Suite 100' },
                        zip: { type: 'string', nullable: true, example: 'S4P 3Y2' },
                      },
                    },
                    isVerified: { type: 'boolean', example: true },
                  },
                },
              },
            },
          },
          nextCursor: {
            type: 'string',
            nullable: true,
            example: 'eyJjcmVhdGVkQXQiOiIyMDI2LTAxLTI5VDE0OjAwOjAwLjAwMFoiLCJpZCI6IjEyMyJ9',
          },
          hasNextPage: {
            type: 'boolean',
            example: true,
          },
        },
      },
    }),
  );
}

export function SwaggerGetReelById() {
  return applyDecorators(
    ApiTags('Reels'),
    ApiOperation({
      summary: 'Get reel by ID',
      description: 'Returns a single reel by ID with current user interaction status.',
    }),
    ApiParam({
      name: 'id',
      description: 'Reel ID',
      example: 'uuid',
    }),
    ApiOkResponse({
      description: 'Reel details',
      schema: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'uuid' },
          videoUrl: {
            type: 'string',
            example: 'https://cdn.example.com/public/business/{id}/reels/video.mp4',
          },
          thumbnailUrl: {
            type: 'string',
            nullable: true,
            example: 'https://cdn.example.com/public/business/{id}/reels/thumbnail.jpg',
          },
          createdAt: {
            type: 'string',
            format: 'date-time',
            example: '2026-01-29T14:00:00.000Z',
          },
          likesCount: { type: 'number', example: 42 },
          savesCount: { type: 'number', example: 10 },
          likedByCurrentUser: { type: 'boolean', example: true },
          savedByCurrentUser: { type: 'boolean', example: false },
          business: {
            type: 'object',
            properties: {
              id: { type: 'string', example: 'uuid' },
              name: { type: 'string', example: 'Best Grooming Studio' },
              categoryId: { type: 'string', example: 'uuid' },
              ratingAvg: { type: 'number', example: 4.5 },
              ratingCount: { type: 'number', example: 127 },
              logoUrl: {
                type: 'string',
                nullable: true,
                example: 'https://cdn.example.com/public/business/{id}/logo/logo.png',
              },
              address: {
                type: 'object',
                nullable: true,
                properties: {
                  countryCode: { type: 'string', example: 'CA' },
                  city: { type: 'string', example: 'Regina' },
                  state: { type: 'string', example: 'SK' },
                  addressLine1: { type: 'string', example: '123 Main St' },
                  addressLine2: { type: 'string', nullable: true, example: 'Suite 100' },
                  zip: { type: 'string', nullable: true, example: 'S4P 3Y2' },
                },
              },
              followersCount: { type: 'number', example: 500 },
              followedBusiness: { type: 'boolean', example: true },
              isVerified: { type: 'boolean', example: true },
            },
          },
        },
      },
    }),
    ApiNotFoundResponse({ description: 'Reel not found' }),
  );
}
