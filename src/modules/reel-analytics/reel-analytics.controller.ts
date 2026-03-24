import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { ReelOwnerGuard } from 'src/common/guards/reel-owner.guard';
import { successResponse } from 'src/common/utils/response.util';

import { AnalyticsRangeDto } from './dto/analytics-range.dto';
import { ReelAnalyticsService } from './reel-analytics.service';
import {
  SwaggerGetFollowers,
  SwaggerGetSources,
  SwaggerGetSummary,
  SwaggerGetTimeseries,
} from './reel-analytics.swagger';

@ApiTags('Reel Analytics')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard, ReelOwnerGuard)
@Controller('analytics/reels')
export class ReelAnalyticsController {
  constructor(private readonly analyticsService: ReelAnalyticsService) {}

  @Get(':reelId/summary')
  @SwaggerGetSummary()
  async getSummary(@Param('reelId') reelId: string, @Query() range: AnalyticsRangeDto) {
    const data = await this.analyticsService.getSummary(reelId, range);
    return successResponse({ data, message: 'Reel analytics summary' });
  }

  @Get(':reelId/timeseries')
  @SwaggerGetTimeseries()
  async getTimeseries(@Param('reelId') reelId: string, @Query() range: AnalyticsRangeDto) {
    const data = await this.analyticsService.getTimeseries(reelId, range);
    return successResponse({ data, message: 'Reel analytics timeseries' });
  }

  @Get(':reelId/sources')
  @SwaggerGetSources()
  async getSources(@Param('reelId') reelId: string, @Query() range: AnalyticsRangeDto) {
    const data = await this.analyticsService.getSources(reelId, range);
    return successResponse({ data, message: 'Reel analytics by source' });
  }

  @Get(':reelId/followers')
  @SwaggerGetFollowers()
  async getFollowers(@Param('reelId') reelId: string, @Query() range: AnalyticsRangeDto) {
    const data = await this.analyticsService.getFollowerGrowth(reelId, range);
    return successResponse({ data, message: 'Follower growth from reel' });
  }
}
