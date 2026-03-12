import { ApiProperty } from '@nestjs/swagger';

export class BillingResumeSubscriptionResponseDto {
  @ApiProperty({ example: 'ACTIVE' })
  status!: 'ACTIVE';

  @ApiProperty({ example: false })
  cancelAtPeriodEnd!: false;

  @ApiProperty({ type: String, format: 'date-time', example: '2026-02-01T00:00:00.000Z' })
  currentPeriodEndAt!: Date;
}
