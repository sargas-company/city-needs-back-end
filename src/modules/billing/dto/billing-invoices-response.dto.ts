import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class BillingInvoiceItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  stripeInvoiceId!: string;

  @ApiProperty()
  amountDue!: number;

  @ApiProperty()
  amountPaid!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  status!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  hostedInvoiceUrl!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  invoicePdfUrl!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  issuedAt!: Date;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  paidAt!: Date | null;
}

export class BillingInvoicesResponseDto {
  @ApiProperty({ type: [BillingInvoiceItemDto] })
  items!: BillingInvoiceItemDto[];

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 10 })
  limit!: number;

  @ApiProperty({ example: 25 })
  total!: number;

  @ApiProperty({ example: 3 })
  pages!: number;
}
