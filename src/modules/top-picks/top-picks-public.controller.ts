import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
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
  async getTopPicks(@CurrentUser() user: User, @Query('cityCode') cityCode: string) {
    const result = await this.topPicksService.getPublicTopPicks(cityCode, user.id);
    return successResponse({ data: result });
  }
}
