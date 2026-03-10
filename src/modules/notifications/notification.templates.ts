import { NotificationType } from '@prisma/client';

export const NOTIFICATION_TEMPLATES: Record<NotificationType, { title: string; body: string }> = {
  BOOKING_CREATED: {
    title: 'New booking',
    body: 'You have a new booking request',
  },
  BOOKING_CONFIRMED: {
    title: 'Booking confirmed',
    body: 'Your booking has been confirmed',
  },
  BOOKING_CANCELLED: {
    title: 'Booking cancelled',
    body: 'A booking has been cancelled',
  },
};
