import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { User, UserRole } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { Roles } from 'src/common/decorators/roles.decorator';
import { SkipBusinessVerification } from 'src/common/decorators/skip-business-verification.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { successResponse } from 'src/common/utils/response.util';

import { GamificationHistoryQueryDto } from './dto/get-history-query.dto';
import { ProcessEventDto } from './dto/process-event.dto';
import { GamificationService } from './gamification.service';

@ApiTags('Gamification')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard, RolesGuard)
@SkipBusinessVerification()
@Controller('gamification')
export class GamificationController {
  constructor(private readonly gamificationService: GamificationService) {}

  @Post('events')
  @Roles(UserRole.ADMIN)
  async processEvent(@Body() dto: ProcessEventDto) {
    await this.gamificationService.enqueueEvent(
      dto.userId,
      dto.eventType,
      dto.idempotencyKey,
      dto.metadata,
    );
    return successResponse({ message: 'Event enqueued' });
  }

  @Get('users/me/status')
  async getMyStatus(@CurrentUser() user: User) {
    const result = await this.gamificationService.getUserStatus(user.id);
    return successResponse(result);
  }

  @Get('users/me/history')
  async getMyHistory(@CurrentUser() user: User, @Query() query: GamificationHistoryQueryDto) {
    const result = await this.gamificationService.getPointHistory(user.id, query);
    return successResponse(result);
  }
}
