import { applyDecorators } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

// ── Admin ───────────────────────────────────────────────────

export function SwaggerCreateTopPickGroup() {
  return applyDecorators(
    ApiTags('Admin Top Picks'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Create Top Picks group',
      description:
        'Creates a new curated Top Picks group for a city. ' +
        'Deactivates any existing active group for the same city. ' +
        'Max 10 businesses, positions must be sequential from 1. ' +
        'Duration cannot exceed 7 days.',
    }),
    ApiResponse({ status: 200, description: 'Group created successfully' }),
    ApiResponse({
      status: 400,
      description: 'Validation error (invalid city, dates, positions, businesses)',
    }),
    ApiResponse({ status: 404, description: 'One or more businesses not found' }),
    ApiResponse({
      status: 409,
      description: 'Overlapping group exists or unique constraint violation',
    }),
  );
}

export function SwaggerGetTopPickGroups() {
  return applyDecorators(
    ApiTags('Admin Top Picks'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'List Top Picks groups',
      description: 'Paginated list of all Top Picks groups. Filterable by cityCode and isActive.',
    }),
    ApiResponse({
      status: 200,
      description: 'Paginated list with meta (total, page, limit, totalPages)',
    }),
  );
}

export function SwaggerGetTopPickGroup() {
  return applyDecorators(
    ApiTags('Admin Top Picks'),
    ApiBearerAuth(),
    ApiOperation({ summary: 'Get Top Picks group by ID' }),
    ApiParam({ name: 'id', description: 'Group UUID' }),
    ApiResponse({ status: 200, description: 'Group with items and business details' }),
    ApiResponse({ status: 404, description: 'Group not found' }),
  );
}

export function SwaggerDeactivateTopPickGroup() {
  return applyDecorators(
    ApiTags('Admin Top Picks'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Deactivate Top Picks group',
      description: 'Sets isActive to false. Idempotent — safe to call multiple times.',
    }),
    ApiParam({ name: 'id', description: 'Group UUID' }),
    ApiResponse({ status: 200, description: 'Group deactivated' }),
    ApiResponse({ status: 404, description: 'Group not found' }),
  );
}

export function SwaggerActivateTopPickGroup() {
  return applyDecorators(
    ApiTags('Admin Top Picks'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Activate Top Picks group',
      description:
        'Sets isActive to true. Deactivates any other active group for the same city. ' +
        'Idempotent — safe to call on an already active group.',
    }),
    ApiParam({ name: 'id', description: 'Group UUID' }),
    ApiResponse({ status: 200, description: 'Group activated' }),
    ApiResponse({ status: 404, description: 'Group not found' }),
  );
}

// ── Public ──────────────────────────────────────────────────

export function SwaggerGetPublicTopPicks() {
  return applyDecorators(
    ApiTags('Top Picks'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Get Top Picks for a city',
      description:
        'Returns curated top businesses for the given city. ' +
        'If an active admin-curated group exists, its items are returned first (filtered by ACTIVE status and APPROVED verification). ' +
        'Remaining slots (up to 10) are filled with fallback businesses sorted by createdAt DESC.',
    }),
    ApiQuery({
      name: 'cityCode',
      required: true,
      description: 'City code from config',
      example: 'Saskatoon',
    }),
    ApiResponse({
      status: 200,
      description: 'Top Picks list with source indicator (GROUP, FALLBACK, or MIXED)',
    }),
    ApiResponse({ status: 400, description: 'Invalid or missing cityCode' }),
  );
}
