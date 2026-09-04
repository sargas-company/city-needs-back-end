import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NeedAdminAction } from '@prisma/client';

export class AdminNeedAuditLogItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  needId!: string;

  @ApiProperty({ description: 'User ID of the admin who performed the action' })
  adminUserId!: string;

  @ApiPropertyOptional({ description: 'Display name or username of the admin', nullable: true })
  adminName?: string | null;

  @ApiPropertyOptional({ description: 'Email address of the admin', nullable: true })
  adminEmail?: string | null;

  @ApiProperty({ enum: NeedAdminAction })
  action!: NeedAdminAction;

  @ApiPropertyOptional({
    description:
      'Action-specific context. For CORRECT_CATEGORY: { fromCategoryId, fromCategoryTitle, toCategoryId, toCategoryTitle }. For CLOSE/CANCEL/ARCHIVE: { reason }.',
    nullable: true,
  })
  meta!: Record<string, unknown> | null;

  @ApiProperty()
  createdAt!: string;
}

export class AdminNeedAuditLogResponseDto {
  @ApiProperty({ type: [AdminNeedAuditLogItemDto] })
  items!: AdminNeedAuditLogItemDto[];

  @ApiProperty()
  meta!: {
    nextCursor: string | null;
    hasNextPage: boolean;
  };
}
