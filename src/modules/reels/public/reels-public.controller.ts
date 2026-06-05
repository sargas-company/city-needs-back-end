// src/modules/reels/public/reels-public.controller.ts

import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';

import { GetReelsQueryDto } from './dto/get-reels-query.dto';
import { ReelsPublicService } from './reels-public.service';
import { SwaggerPublicReels, SwaggerGetReelById } from './reels-public.swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { OptionalAuthGuard } from '../../../common/guards/optional-auth.guard';
import { successResponse } from '../../../common/utils/response.util';

@ApiTags('Reels')
@ApiBearerAuth()
@Controller('/reels')
@UseGuards(OptionalAuthGuard)
export class ReelsPublicController {
  constructor(private readonly reelsPublicService: ReelsPublicService) {}

  @Get()
  @SwaggerPublicReels()
  async getReels(@Query() query: GetReelsQueryDto, @CurrentUser() user?: User) {
    const result = await this.reelsPublicService.getReels(query, user?.id ?? null);
    return successResponse(result);
  }

  @Get(':id')
  @SwaggerGetReelById()
  async getReelById(@Param('id') reelId: string, @CurrentUser() user?: User) {
    const result = await this.reelsPublicService.getReelById(reelId, user?.id ?? null);
    return successResponse(result);
  }
}
