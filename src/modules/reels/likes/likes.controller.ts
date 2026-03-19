import { Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { LikesService } from './likes.service';
import { SwaggerToggleLike } from './likes.swagger';

@ApiTags('Reel Likes')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard)
@Controller('reels')
export class LikesController {
  constructor(private readonly likesService: LikesService) {}

  @Post(':id/like')
  @SwaggerToggleLike()
  async toggleLike(@CurrentUser() user: User, @Param('id') reelId: string) {
    const result = await this.likesService.toggleLike(user.id, reelId);

    return successResponse({
      data: result,
      message: result.liked ? 'Reel liked' : 'Reel unliked',
    });
  }
}
