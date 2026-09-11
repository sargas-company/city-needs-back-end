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
        'Returns paginated notifications for the authenticated user, ordered by newest first.\n\n' +
        'Rows of type `NEED_CREATED_NEARBY` carry `needAvailability`, re-checked against the ' +
        "business's service area, the need's status and its expiry at the moment of the request: " +
        '`{ isAvailable, reason, message }`, or `null` when the check does not apply (any other ' +
        'notification type, or an owner with no business). When `isAvailable` is false, render ' +
        '`message` in place of the opportunity and do not route to the need. `reason` is one of ' +
        '`EXPIRED`, `OUT_OF_SERVICE_AREA`, `CLOSED`, `GONE` — note that the first two deliberately ' +
        'share one message, which names both possibilities.',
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

export function SwaggerConfirmDelivered() {
  return applyDecorators(
    ApiTags('Notifications'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Confirm push delivery',
      description:
        'Called by the app when the push behind a notification arrives on the device. ' +
        'Notifications that are not delivery-tracked answer 200 without changing anything.',
    }),
    ApiParam({
      name: 'id',
      description: 'Notification ID',
      example: 'uuid',
    }),
    ApiOkResponse({
      description: 'Delivery confirmed',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}

export function SwaggerConfirmOpened() {
  return applyDecorators(
    ApiTags('Notifications'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Confirm push opened',
      description:
        'Called by the app when the user taps the push. Also marks the notification as read, ' +
        'so it replaces a separate mark-as-read call.',
    }),
    ApiParam({
      name: 'id',
      description: 'Notification ID',
      example: 'uuid',
    }),
    ApiOkResponse({
      description: 'Open confirmed',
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

export function SwaggerDeleteNotification() {
  return applyDecorators(
    ApiTags('Notifications'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Delete notification',
      description:
        'Deletes a single notification of the authenticated user. An id that is already gone ' +
        'answers 200 with a null payload, so a repeated delete is not an error.',
    }),
    ApiParam({
      name: 'id',
      description: 'Notification ID',
      example: 'uuid',
    }),
    ApiOkResponse({
      description: 'Notification deleted',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}

export function SwaggerClearNotifications() {
  return applyDecorators(
    ApiTags('Notifications'),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Clear all notifications',
      description:
        'Deletes every notification of the authenticated user and returns how many were removed.',
    }),
    ApiOkResponse({
      description: 'Notifications cleared',
    }),
    ApiUnauthorizedResponse({
      description: 'Unauthorized',
    }),
  );
}
