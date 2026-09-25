import { ApiProperty } from '@nestjs/swagger';
import { BusinessVerificationStatus } from '@prisma/client';

import {
  AdminVerificationBusinessDetailDto,
  AdminVerificationFileDto,
  AdminVerificationRequestedCategoryDto,
} from './admin-verification-list-item.dto';

export class AdminVerificationDetailDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: BusinessVerificationStatus })
  status!: BusinessVerificationStatus;

  @ApiProperty({ type: String, nullable: true })
  submittedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  reviewedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  rejectionReason!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({ type: AdminVerificationFileDto, nullable: true })
  verificationFile!: AdminVerificationFileDto | null;

  @ApiProperty({
    type: AdminVerificationRequestedCategoryDto,
    nullable: true,
    description:
      'Main category the owner asked to move to with these documents; the business moves there ' +
      'on approval. Review the documents against it, not the current category. null for a ' +
      'plain verification.',
  })
  requestedCategory!: AdminVerificationRequestedCategoryDto | null;

  @ApiProperty()
  business!: AdminVerificationBusinessDetailDto;
}
