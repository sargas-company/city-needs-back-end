import { ApiProperty } from '@nestjs/swagger';
import { NeedAdminAction, NeedStatus } from '@prisma/client';

export class AdminNeedActionResponseDto {
  @ApiProperty({ description: 'The need ID that was acted on' })
  needId!: string;

  @ApiProperty({ enum: NeedAdminAction, description: 'The action that was performed' })
  action!: NeedAdminAction;

  @ApiProperty({ enum: NeedStatus, description: 'The new status of the need' })
  status!: NeedStatus;

  @ApiProperty({ description: 'ISO timestamp of when the action was recorded' })
  auditedAt!: string;
}
