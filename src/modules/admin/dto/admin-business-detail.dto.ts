import { ApiProperty } from '@nestjs/swagger';
import { BusinessStatus, ContactMethod } from '@prisma/client';
import { BusinessVideoDto } from 'src/modules/auth/dto/auth-me.dto';

import { AdminBusinessVerificationDto } from './admin-business-verification.dto';

export class AdminBusinessDetailDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  phone!: string;

  @ApiProperty({ enum: ContactMethod, nullable: true })
  preferredContactMethod!: ContactMethod | null;

  @ApiProperty({ enum: BusinessStatus })
  status!: BusinessStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'When an admin moved the business into a category that requires verification without an ' +
      'approved one, which counts in place of that verification. NULL otherwise. Does not earn ' +
      'the "Verified" badge.',
  })
  verificationWaivedAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;

  @ApiProperty({
    type: 'object',
    nullable: true,
    additionalProperties: false,
    properties: {
      id: { type: 'string' },
      url: { type: 'string' },
      type: { type: 'string' },
    },
  })
  logo!: {
    id: string;
    url: string;
    type: string;
  } | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: false,
    properties: {
      id: { type: 'string' },
      email: { type: 'string', nullable: true },
      username: { type: 'string', nullable: true },
      phone: { type: 'string', nullable: true },
    },
  })
  owner!: {
    id: string;
    email: string | null;
    username: string | null;
    phone: string | null;
  };

  @ApiProperty({
    type: 'object',
    additionalProperties: false,
    properties: {
      id: { type: 'string' },
      title: { type: 'string' },
      slug: { type: 'string' },
      description: { type: 'string', nullable: true },
      requiresVerification: { type: 'boolean' },
      gracePeriodHours: { type: 'number', nullable: true },
    },
  })
  category!: {
    id: string;
    title: string;
    slug: string;
    description: string | null;
    requiresVerification: boolean;
    gracePeriodHours: number | null;
  };

  @ApiProperty({
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        slug: { type: 'string' },
      },
    },
    description:
      'Other categories the business is found under, sorted by title. The main category is not repeated.',
  })
  additionalCategories!: Array<{
    id: string;
    title: string;
    slug: string;
  }>;

  @ApiProperty({
    type: 'object',
    nullable: true,
    additionalProperties: false,
    properties: {
      id: { type: 'string' },
      countryCode: { type: 'string' },
      city: { type: 'string' },
      state: { type: 'string' },
      addressLine1: { type: 'string' },
      addressLine2: { type: 'string', nullable: true },
      zip: { type: 'string', nullable: true },
    },
  })
  address!: {
    id: string;
    countryCode: string;
    city: string;
    state: string;
    addressLine1: string;
    addressLine2: string | null;
    zip: string | null;
  } | null;

  @ApiProperty({
    type: 'array',
    items: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        url: { type: 'string' },
        type: { type: 'string' },
        mimeType: { type: 'string', nullable: true },
        sizeBytes: { type: 'number', nullable: true },
        originalName: { type: 'string', nullable: true },
        createdAt: { type: 'string' },
      },
    },
  })
  files!: Array<{
    id: string;
    url: string;
    type: string;
    mimeType: string | null;
    sizeBytes: number | null;
    originalName: string | null;
    createdAt: string;
  }>;

  @ApiProperty({
    type: [AdminBusinessVerificationDto],
  })
  verifications!: AdminBusinessVerificationDto[];

  @ApiProperty({ type: () => BusinessVideoDto, nullable: true })
  video!: BusinessVideoDto | null;
}
