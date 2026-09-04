import { ApiProperty } from '@nestjs/swagger';

export class BusinessByCategoryDto {
  @ApiProperty()
  categoryId!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  count!: number;
}

export class StatisticsTotalsDto {
  @ApiProperty({ description: 'Total users (excluding deleted)' })
  users!: number;

  @ApiProperty({ description: 'Total active and pending businesses' })
  businesses!: number;

  @ApiProperty({ description: 'New users in period' })
  newUsers!: number;

  @ApiProperty({ description: 'Total reels' })
  reels!: number;
}

export class MetricDefinitionsDto {
  @ApiProperty()
  totalUsers!: string;

  @ApiProperty()
  newUsers!: string;

  @ApiProperty()
  totalBusinesses!: string;

  @ApiProperty()
  newBusinesses!: string;

  @ApiProperty()
  needsPosted!: string;

  @ApiProperty()
  matchedNeeds!: string;

  @ApiProperty()
  zeroMatchNeeds!: string;

  @ApiProperty()
  completedNeeds!: string;

  @ApiProperty()
  cancelledNeeds!: string;

  @ApiProperty()
  conversionRate!: string;

  @ApiProperty()
  matchRate!: string;
}

export class TimelinePointDto {
  @ApiProperty({ description: 'Bucket timestamp / date string' })
  date!: string;

  @ApiProperty({ description: 'Display label for the chart' })
  formattedDate!: string;

  @ApiProperty()
  needsPosted!: number;

  @ApiProperty()
  matchedNeeds!: number;

  @ApiProperty()
  completedNeeds!: number;

  @ApiProperty()
  cancelledNeeds!: number;

  @ApiProperty()
  newUsers!: number;

  @ApiProperty()
  newBusinesses!: number;
}

export class CategoryBreakdownItemDto {
  @ApiProperty()
  categoryId!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  needsCount!: number;

  @ApiProperty()
  businessesCount!: number;

  @ApiProperty()
  completedCount!: number;
}

export class StatusBreakdownItemDto {
  @ApiProperty()
  status!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty()
  count!: number;

  @ApiProperty()
  color!: string;
}

export class FilterSummaryDto {
  @ApiProperty()
  datePreset!: string;

  @ApiProperty({ nullable: true })
  startDate!: string | null;

  @ApiProperty({ nullable: true })
  endDate!: string | null;

  @ApiProperty({ nullable: true })
  city!: string | null;

  @ApiProperty({ nullable: true })
  categoryId!: string | null;

  @ApiProperty({ nullable: true })
  categoryTitle!: string | null;
}

export class AdminStatisticsSummaryDto {
  // Core Marketplace Metrics
  @ApiProperty({ description: 'Total platform users (excluding deleted)' })
  totalUsers!: number;

  @ApiProperty({ description: 'New users registered within the filtered date range' })
  newUsers!: number;

  @ApiProperty({ description: 'Total active and pending businesses matching filters' })
  totalBusinesses!: number;

  @ApiProperty({ description: 'New businesses registered within the filtered date range' })
  newBusinesses!: number;

  @ApiProperty({ description: 'Needs posted within the filtered date range' })
  needsPosted!: number;

  @ApiProperty({ description: 'Needs posted within range that successfully matched ≥1 business' })
  matchedNeeds!: number;

  @ApiProperty({ description: 'Needs posted within range that had zero matches' })
  zeroMatchNeeds!: number;

  @ApiProperty({ description: 'Needs posted within range that reached COMPLETED status' })
  completedNeeds!: number;

  @ApiProperty({ description: 'Needs posted within range that were CANCELLED' })
  cancelledNeeds!: number;

  @ApiProperty({
    description: 'Marketplace conversion rate ((completedNeeds / needsPosted) * 100)',
  })
  conversionRate!: number;

  @ApiProperty({ description: 'Match rate ((matchedNeeds / needsPosted) * 100)' })
  matchRate!: number;

  // Definitions for transparent auditability and UI tooltips
  @ApiProperty({ type: MetricDefinitionsDto })
  definitions!: MetricDefinitionsDto;

  // Visual Chart Feeds
  @ApiProperty({ type: [TimelinePointDto] })
  timeline!: TimelinePointDto[];

  @ApiProperty({ type: [CategoryBreakdownItemDto] })
  categoryBreakdown!: CategoryBreakdownItemDto[];

  @ApiProperty({ type: [StatusBreakdownItemDto] })
  statusBreakdown!: StatusBreakdownItemDto[];

  @ApiProperty({ type: FilterSummaryDto })
  filterSummary!: FilterSummaryDto;

  // Backwards compatibility fields
  @ApiProperty({ type: [BusinessByCategoryDto] })
  businessesByCategory!: BusinessByCategoryDto[];

  @ApiProperty({ type: StatisticsTotalsDto })
  totals!: StatisticsTotalsDto;
}
