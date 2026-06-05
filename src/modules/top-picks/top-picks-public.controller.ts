import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { SkipBusinessVerification } from 'src/common/decorators/skip-business-verification.decorator';
import { successResponse } from 'src/common/utils/response.util';

import { TopPicksService } from './top-picks.service';
import { SwaggerGetPublicTopPicks } from './top-picks.swagger';
import { OptionalAuthGuard } from '../../common/guards/optional-auth.guard';

@ApiTags('Top Picks')
@ApiBearerAuth()
@UseGuards(OptionalAuthGuard)
@SkipBusinessVerification()
@Controller('top-picks')
export class TopPicksPublicController {
  constructor(private readonly topPicksService: TopPicksService) {}

  @Get()
  @SwaggerGetPublicTopPicks()
  async getTopPicks(@Query('cityCode') cityCode: string, @CurrentUser() user?: User) {
    const result = await this.topPicksService.getPublicTopPicks(cityCode, user?.id ?? null);
    return successResponse({ data: result });
  }
}
