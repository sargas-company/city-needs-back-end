import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { ReportReelDto } from './dto/report-reel.dto';
import { ReportsService } from './reports.service';
import { SwaggerReportReel } from './reports.swagger';

@ApiTags('Reel Reports')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard)
@Controller('reels')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Post(':id/report')
  @SwaggerReportReel()
  async reportReel(
    @CurrentUser() user: User,
    @Param('id') reelId: string,
    @Body() dto: ReportReelDto,
  ) {
    const result = await this.reportsService.reportReel(user.id, reelId, dto.reason);

    return successResponse({
      data: result,
      message: result.alreadyReported ? 'Reel already reported' : 'Reel reported',
    });
  }
}
