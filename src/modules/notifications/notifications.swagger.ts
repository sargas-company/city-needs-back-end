import { applyDecorators } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

export function SwaggerListNotifications() {
  return applyDecorators(
    ApiTags('Notifications'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'List notifications',
      description:
        'Returns paginated notifications for the authenticated user, ordered by newest first.',
    }),
    ApiQuery({
      name: 'cursor',
      required: false,
      description: 'Cursor ID to paginate from',
      example: 'uuid',
    }),
    ApiQuery({
      name: 'limit',
      required: false,
      description: 'Number of items to return (default 20, max 50)',
      example: 20,
    }),
    ApiOkResponse({
      description: 'Paginated notifications list',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}

export function SwaggerUnreadCount() {
  return applyDecorators(
    ApiTags('Notifications'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Get unread notifications count',
      description: 'Returns the number of unread notifications for the authenticated user.',
    }),
    ApiOkResponse({
      description: 'Unread notifications count',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}

export function SwaggerMarkAsRead() {
  return applyDecorators(
    ApiTags('Notifications'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Mark notification as read',
      description: 'Marks a single notification as read by setting readAt timestamp.',
    }),
    ApiParam({
      name: 'id',
      description: 'Notification ID',
      example: 'uuid',
    }),
    ApiOkResponse({
      description: 'Notification marked as read',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}

export function SwaggerMarkAllAsRead() {
  return applyDecorators(
    ApiTags('Notifications'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Mark all notifications as read',
      description: 'Marks all unread notifications for the authenticated user as read.',
    }),
    ApiOkResponse({
      description: 'All notifications marked as read',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}

export function SwaggerTestPush() {
  return applyDecorators(
    ApiTags('Notifications'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Send test push notification',
      description: 'Sends a test push notification to the authenticated user to verify FCM setup.',
    }),
    ApiOkResponse({
      description: 'Test notification sent',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}
