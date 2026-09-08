import { Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { NotificationType, User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { SkipBusinessVerification } from 'src/common/decorators/skip-business-verification.decorator';
import { CursorPaginationQueryDto } from 'src/common/dto/cursor-pagination.dto';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { successResponse } from 'src/common/utils/response.util';

import { NotificationsService } from './notifications.service';
import {
  SwaggerClearNotifications,
  SwaggerConfirmDelivered,
  SwaggerConfirmOpened,
  SwaggerDeleteNotification,
  SwaggerListNotifications,
  SwaggerMarkAllAsRead,
  SwaggerMarkAsRead,
  SwaggerTestPush,
  SwaggerUnreadCount,
} from './notifications.swagger';

@ApiTags('Notifications')
@ApiBearerAuth()
@UseGuards(DbUserAuthGuard)
@SkipBusinessVerification()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @SwaggerListNotifications()
  async list(@CurrentUser() user: User, @Query() query: CursorPaginationQueryDto) {
    const result = await this.notificationsService.listByUser(user.id, {
      cursor: query.cursor,
      limit: query.limit,
    });

    return successResponse({
      data: result.data,
      nextCursor: result.nextCursor,
      message: 'Notifications list',
    });
  }

  @Get('unread-count')
  @SwaggerUnreadCount()
  async unreadCount(@CurrentUser() user: User) {
    const count = await this.notificationsService.getUnreadCount(user.id);

    return successResponse({
      data: { count },
      message: 'Unread notifications count',
    });
  }

  @Patch(':id/read')
  @SwaggerMarkAsRead()
  async markAsRead(@CurrentUser() user: User, @Param('id') id: string) {
    const found = await this.notificationsService.markAsRead(user.id, id);

    return successResponse({
      data: found ? { success: true } : null,
      message: found ? 'Notification marked as read' : 'Notification not found',
    });
  }

  @Post(':id/delivered')
  @SwaggerConfirmDelivered()
  async confirmDelivered(@CurrentUser() user: User, @Param('id') id: string) {
    const found = await this.notificationsService.confirmDelivered(user.id, id);

    return successResponse({
      data: found ? { success: true } : null,
      message: found ? 'Notification delivery confirmed' : 'Notification not found',
    });
  }

  @Post(':id/opened')
  @SwaggerConfirmOpened()
  async confirmOpened(@CurrentUser() user: User, @Param('id') id: string) {
    const found = await this.notificationsService.confirmOpened(user.id, id);

    return successResponse({
      data: found ? { success: true } : null,
      message: found ? 'Notification open confirmed' : 'Notification not found',
    });
  }

  @Post('read-all')
  @SwaggerMarkAllAsRead()
  async markAllAsRead(@CurrentUser() user: User) {
    await this.notificationsService.markAllAsRead(user.id);

    return successResponse({
      data: { success: true },
      message: 'All notifications marked as read',
    });
  }

  @Delete(':id')
  @SwaggerDeleteNotification()
  async remove(@CurrentUser() user: User, @Param('id') id: string) {
    const found = await this.notificationsService.deleteOne(user.id, id);

    return successResponse({
      data: found ? { success: true } : null,
      message: found ? 'Notification deleted' : 'Notification not found',
    });
  }

  @Delete()
  @SwaggerClearNotifications()
  async clear(@CurrentUser() user: User) {
    const count = await this.notificationsService.deleteAll(user.id);

    return successResponse({
      data: { count },
      message: 'Notifications cleared',
    });
  }

  @Post('test')
  @SwaggerTestPush()
  async testPush(@CurrentUser() user: User) {
    await this.notificationsService.sendToUser({
      userId: user.id,
      type: NotificationType.BOOKING_CREATED,
      data: { test: 'true' },
    });

    return successResponse({
      data: { success: true },
      message: 'Test notification sent',
    });
  }
}
