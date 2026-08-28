import { AdminNeedNotificationCursor } from './admin-cursor.types';

export function encodeNeedNotificationCursor(payload: AdminNeedNotificationCursor): string {
  return Buffer.from(JSON.stringify(payload)).toString('base64');
}
