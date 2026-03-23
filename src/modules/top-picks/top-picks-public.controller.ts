import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SkipBusinessVerification } from 'src/common/decorators/skip-business-verification.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { TopPicksService } from './top-picks.service';
import { SwaggerGetPublicTopPicks } from './top-picks.swagger';

@ApiTags('Top Picks')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard)
@SkipBusinessVerification()
@Controller('top-picks')
export class TopPicksPublicController {
  constructor(private readonly topPicksService: TopPicksService) {}

  @Get()
  @SwaggerGetPublicTopPicks()
  async getTopPicks(@Query('cityCode') cityCode: string) {
    const result = await this.topPicksService.getPublicTopPicks(cityCode);
    return successResponse({ data: result });
  }
}
