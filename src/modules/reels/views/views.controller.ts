import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { CreateReelViewDto } from './dto/create-reel-view.dto';
import { ViewsService } from './views.service';

@ApiTags('Reel Views')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard)
@Controller('reels')
export class ViewsController {
  constructor(private readonly viewsService: ViewsService) {}

  @Post(':id/view')
  async trackView(
    @CurrentUser() user: User,
    @Param('id') reelId: string,
    @Body() dto: CreateReelViewDto,
  ) {
    await this.viewsService.trackView(user, reelId, dto);

    return successResponse({
      data: null,
      message: 'View tracked',
    });
  }
}
