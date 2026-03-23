import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { GetLikedReelsQueryDto } from './dto/get-liked-reels-query.dto';
import { LikesService } from './likes.service';
import { SwaggerGetLikedReels, SwaggerToggleLike } from './likes.swagger';

@ApiTags('Reel Likes')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard)
@Controller('reels')
export class LikesController {
  constructor(private readonly likesService: LikesService) {}

  @Get('/liked')
  @SwaggerGetLikedReels()
  async getLikedReels(@CurrentUser() user: User, @Query() query: GetLikedReelsQueryDto) {
    const result = await this.likesService.getLikedReels(user.id, query.cursor, query.limit);
    return successResponse(result);
  }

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
