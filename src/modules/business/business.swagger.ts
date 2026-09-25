// src/modules/business/business.swagger.ts
import { applyDecorators } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  getSchemaPath,
} from '@nestjs/swagger';
import {
  CursorPaginationMetaDto,
  CursorPaginationResponseDto,
} from 'src/common/dto/cursor-pagination.dto';

import { BusinessLogoDto } from './dto/business-logo.dto';
import { BusinessPublicResponseDto } from './dto/business-public-response.dto';
import { SubmitVerificationResponseDto } from './dto/submit-verification.dto';
import { UpdateBusinessLogoDto } from './dto/update-business-logo.dto';
import { BusinessBookingItemDto } from '../booking/dto/business-booking-item.dto';

const videoShape = {
  type: 'object',
  nullable: true,
  properties: {
    id: { type: 'string' },
    processingStatus: { type: 'string', enum: ['UPLOADED', 'PROCESSING', 'READY', 'FAILED'] },
    status: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED', 'RESUBMISSION'] },
    processedUrl: { type: 'string', nullable: true },
    thumbnailUrl: { type: 'string', nullable: true },
    durationSeconds: { type: 'number', nullable: true },
    width: { type: 'number', nullable: true },
    height: { type: 'number', nullable: true },
    rejectionReason: { type: 'string', nullable: true },
    resubmissionReason: { type: 'string', nullable: true },
    submittedAt: { type: 'string', nullable: true },
    reviewedAt: { type: 'string', nullable: true },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
};

export function SwaggerGetMyVideo() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Get my business video',
      description:
        'Returns the current video with its processing and review status. ' +
        'Returns null if no video has been uploaded. ' +
        'Use processingStatus (UPLOADED→PROCESSING→READY/FAILED) and status (PENDING→APPROVED/REJECTED/RESUBMISSION) to display the current state.',
    }),
    ApiOkResponse({
      description: 'Current video or null',
      schema: {
        type: 'object',
        properties: { data: { type: 'object', properties: { video: videoShape } } },
      },
    }),
    ApiForbiddenResponse({ description: 'Business not found for current user' }),
  );
}

export function SwaggerUploadMyVideo() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Upload or replace business video',
      description:
        'Uploads a new video for the business. If a video already exists, it is replaced. ' +
        'Blocked if the current video is still processing (UPLOADED or PROCESSING). ' +
        'Accepted formats: mp4, mov. Max size: 100MB. Max duration: 60s. ' +
        'After upload the video goes through: processing (FFmpeg) → admin review → APPROVED/REJECTED.',
    }),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        properties: { file: { type: 'string', format: 'binary' } },
      },
    }),
    ApiCreatedResponse({
      description: 'Video uploaded and enqueued for processing',
      schema: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              processingStatus: { type: 'string', example: 'UPLOADED' },
            },
          },
        },
      },
    }),
    ApiBadRequestResponse({ description: 'Invalid file type, size/duration exceeds limit' }),
    ApiNotFoundResponse({ description: 'Business not found for current user' }),
    ApiForbiddenResponse({ description: 'Business not found for current user' }),
  );
}

export function SwaggerDeleteMyVideo() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Delete business video',
      description: 'Deletes the current business video and all associated S3 files.',
    }),
    ApiOkResponse({
      description: 'Video deleted',
      schema: {
        type: 'object',
        properties: {
          data: { type: 'object', properties: { deleted: { type: 'boolean', example: true } } },
        },
      },
    }),
    ApiNotFoundResponse({ description: 'Video not found' }),
    ApiForbiddenResponse({ description: 'Business not found for current user' }),
  );
}

export function SwaggerGetMyBusinessPhotos() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Get my business photos',
      description: 'Returns all photos belonging to the current business owner.',
    }),
    ApiOkResponse({
      description: 'List of business photos',
      schema: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              photos: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', example: 'c3b0f9c4-6c1e-4f61-9e5b-9f9e6a1c1234' },
                    url: {
                      type: 'string',
                      example: 'https://cdn.example.com/public/business/photos/photo.webp',
                    },
                    createdAt: { type: 'string', example: '2026-04-23T10:00:00.000Z' },
                  },
                },
              },
            },
          },
        },
      },
    }),
    ApiForbiddenResponse({ description: 'Business not found for current user' }),
  );
}

export function SwaggerAddBusinessPhoto() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Add business photo',
      description:
        'Uploads a new photo for the business. Max 15 photos allowed. ' +
        'Accepted formats: JPEG, PNG, WebP, HEIC/HEIF. Max size: 15MB. ' +
        'Image is converted to WebP (1600×1600 max) before storage.',
    }),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        properties: { file: { type: 'string', format: 'binary' } },
      },
    }),
    ApiCreatedResponse({
      description: 'Photo uploaded successfully',
      schema: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              id: { type: 'string', example: 'c3b0f9c4-6c1e-4f61-9e5b-9f9e6a1c1234' },
              url: {
                type: 'string',
                example: 'https://cdn.example.com/public/business/photos/photo.webp',
              },
            },
          },
        },
      },
    }),
    ApiBadRequestResponse({
      description: 'Invalid file type, size exceeds limit, or max 15 photos reached',
    }),
    ApiForbiddenResponse({ description: 'Business not found for current user' }),
  );
}

export function SwaggerDeleteBusinessPhoto() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Delete business photo',
      description:
        'Deletes a business photo by ID. ' +
        'Cannot delete the last remaining photo (minimum 1 required).',
    }),
    ApiOkResponse({
      description: 'Photo deleted successfully',
      schema: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: { deleted: { type: 'boolean', example: true } },
          },
        },
      },
    }),
    ApiNotFoundResponse({ description: 'Photo not found or does not belong to this business' }),
    ApiBadRequestResponse({ description: 'Cannot delete the last photo' }),
    ApiForbiddenResponse({ description: 'Business not found for current user' }),
  );
}

export function SwaggerUpdateMyBusinessLogo() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      description:
        'Uploads and replaces the logo of the current user business. ' +
        'Previous logo (if exists) will be permanently deleted.',
    }),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      description: 'Business logo file',
      type: UpdateBusinessLogoDto,
    }),
    ApiOkResponse({
      description: 'Business logo updated',
      type: BusinessLogoDto,
    }),
  );
}

export function SwaggerGetBusinessById() {
  return applyDecorators(
    ApiOperation({
      summary: 'Get active business by id',
      description:
        'Returns public business profile by id. ' + 'Business must exist and have ACTIVE status.',
    }),
    ApiOkResponse({
      description: 'Active business profile',
      type: BusinessPublicResponseDto,
    }),
    ApiNotFoundResponse({
      description: 'Business not found or not active',
    }),
  );
}

export function SwaggerGetBusinessBookings() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiExtraModels(CursorPaginationResponseDto, CursorPaginationMetaDto, BusinessBookingItemDto),
    ApiOperation({
      summary: 'Get business bookings (cursor pagination)',
      description:
        'Returns paginated list of bookings for the business owner. ' +
        'Supports filtering by status and date, with cursor-based pagination.',
    }),
    ApiQuery({
      name: 'status',
      required: false,
      description: 'Filter by booking status',
      enum: ['PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED'],
    }),
    ApiQuery({
      name: 'date',
      required: false,
      description: 'Filter by date (YYYY-MM-DD format in business local time)',
      example: '2026-02-05',
    }),
    ApiQuery({
      name: 'cursor',
      required: false,
      description: 'Cursor for pagination',
    }),
    ApiQuery({
      name: 'limit',
      required: false,
      description: 'Number of items per page',
      example: 10,
    }),
    ApiOkResponse({
      description: 'List of business bookings',
      schema: {
        allOf: [
          { $ref: getSchemaPath(CursorPaginationResponseDto) },
          {
            properties: {
              data: {
                type: 'array',
                items: { $ref: getSchemaPath(BusinessBookingItemDto) },
              },
            },
          },
        ],
      },
    }),
    ApiNotFoundResponse({
      description: 'Business not found',
    }),
  );
}

export function SwaggerSubmitVerification() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Submit business verification',
      description:
        'Allows business owner to submit verification with a document. ' +
        'Can be used in the following scenarios:\n' +
        '- First-time verification for businesses with optional verification categories\n' +
        '- Businesses that skipped verification during onboarding (grace period)\n' +
        '- Resubmission after admin requested changes (RESUBMISSION status)\n' +
        '- Resubmission after rejection (REJECTED status)\n' +
        '- Moving to a category that requires verification: send `requestedCategoryId` ' +
        '(and `requestedAdditionalCategoryIds`); the business moves there when the ' +
        'verification is approved\n\n' +
        'Creates a new verification record with PENDING status. ' +
        'Cannot submit if there is an active verification (PENDING or APPROVED).',
    }),
    ApiOkResponse({
      description: 'Verification submitted successfully',
      type: SubmitVerificationResponseDto,
    }),
    ApiBadRequestResponse({
      description:
        'Invalid verification file or file type; or a requested category that cannot be used: ' +
        'invalid selection, the current category, one that does not require verification, or ' +
        'a priced category while the business has no price',
    }),
    ApiForbiddenResponse({
      description: 'Business not found or verification file does not belong to your business',
    }),
    ApiNotFoundResponse({
      description: 'Verification is locked (PENDING/APPROVED) or invalid status for resubmission',
    }),
  );
}

export function SwaggerUploadVerificationFile() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Upload verification document',
      description:
        'Upload a verification document for business verification. ' +
        'Use this endpoint to upload a new document when resubmitting after RESUBMISSION status or REJECTED status. ' +
        'Supported formats: PDF, JPEG, PNG, WEBP, DOC, DOCX, TXT. Max size: 15MB. ' +
        'Only draft files (not attached to verifications) will be replaced.',
    }),
    ApiOkResponse({
      description: 'File uploaded successfully',
      schema: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          data: {
            type: 'object',
            properties: {
              file: {
                type: 'object',
                properties: {
                  id: { type: 'string', example: '550e8400-e29b-41d4-a716-446655440000' },
                  url: {
                    type: 'string',
                    example: '/files/550e8400-e29b-41d4-a716-446655440000/signed-url',
                  },
                  type: { type: 'string', example: 'BUSINESS_VERIFICATION_DOCUMENT' },
                  originalName: { type: 'string', example: 'business-license.pdf' },
                  mimeType: { type: 'string', example: 'application/pdf' },
                  sizeBytes: { type: 'number', example: 245678 },
                },
              },
            },
          },
        },
      },
    }),
    ApiBadRequestResponse({
      description: 'Invalid file type or file size exceeds 15MB',
    }),
    ApiForbiddenResponse({
      description: 'Business not found or verification is locked (PENDING/APPROVED)',
    }),
  );
}

export function SwaggerGetCurrentVerificationFile() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Get current draft verification file',
      description:
        'Returns the current draft verification file (not attached to any verification). ' +
        'Returns null if no draft file exists. Use this to check if a file was uploaded before submitting verification.',
    }),
    ApiOkResponse({
      description: 'Current draft verification file or null',
      schema: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          data: {
            type: 'object',
            properties: {
              file: {
                oneOf: [
                  {
                    type: 'object',
                    properties: {
                      id: { type: 'string', example: '550e8400-e29b-41d4-a716-446655440000' },
                      url: {
                        type: 'string',
                        example: '/files/550e8400-e29b-41d4-a716-446655440000/signed-url',
                      },
                      type: { type: 'string', example: 'BUSINESS_VERIFICATION_DOCUMENT' },
                      originalName: { type: 'string', example: 'business-license.pdf' },
                      mimeType: { type: 'string', example: 'application/pdf' },
                      sizeBytes: { type: 'number', example: 245678 },
                      createdAt: { type: 'string', example: '2026-02-10T12:00:00.000Z' },
                    },
                  },
                  { type: 'null' },
                ],
              },
            },
          },
        },
      },
    }),
    ApiForbiddenResponse({
      description: 'Business not found',
    }),
  );
}

export function SwaggerDeleteVerificationFile() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Delete draft verification file',
      description:
        'Deletes a draft verification file by ID. ' +
        'Can only delete files not attached to any verification. ' +
        'Files attached to verifications (regardless of status) cannot be deleted to preserve history.',
    }),
    ApiOkResponse({
      description: 'File deleted successfully',
      schema: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          data: {
            type: 'object',
            properties: {
              deleted: { type: 'boolean', example: true },
            },
          },
        },
      },
    }),
    ApiNotFoundResponse({
      description: 'File not found',
    }),
    ApiForbiddenResponse({
      description: 'Not a verification file or file does not belong to your business',
    }),
    ApiBadRequestResponse({
      description: 'Cannot delete file attached to verification',
    }),
  );
}
