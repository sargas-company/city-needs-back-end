import { NotificationType } from '@prisma/client';

/**
 * Emitted right after a notification row is persisted, before the push behind it is queued.
 *
 * `ChatGateway` listens for it and forwards it to the user's socket mailbox. That is the path
 * that keeps the in-app unread counter live on a device the push never reaches — notifications
 * turned off in the OS, no registered device, or a provider failure — none of which stop the
 * row from being created.
 *
 * The event is a signal, not the data: the app re-reads `/notifications/unread-count` exactly
 * as it does when a push arrives, so the number keeps a single source of truth.
 */
export const NOTIFICATION_CREATED_EVENT = 'notification.created';

export interface NotificationCreatedPayload {
  userId: string;
  notificationId: string;
  type: NotificationType;
}
