import { Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { FollowsService } from './follows.service';
import { SwaggerToggleFollow } from './follows.swagger';

@ApiTags('Business Follows')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard)
@Controller('businesses')
export class FollowsController {
  constructor(private readonly followsService: FollowsService) {}

  @Post(':id/follow')
  @SwaggerToggleFollow()
  async toggleFollow(@CurrentUser() user: User, @Param('id') businessId: string) {
    const result = await this.followsService.toggleFollow(user.id, businessId);

    return successResponse({
      data: result,
      message: result.followed ? 'Business followed' : 'Business unfollowed',
    });
  }
}
