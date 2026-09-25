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
  BOOKING_REMINDER: {
    title: 'Upcoming booking',
    body: 'Your booking is coming up soon',
  },
  BOOKING_RESCHEDULE_PROPOSED: {
    title: 'New time proposed',
    body: 'The business proposed another time for your booking',
  },
  BOOKING_RESCHEDULE_ACCEPTED: {
    title: 'New time accepted',
    body: 'The customer accepted the time you proposed',
  },
  BOOKING_RESCHEDULE_DECLINED: {
    title: 'New time declined',
    body: 'The customer declined the time you proposed. The booking is still open',
  },
  REEL_FROM_SAVED_BUSINESS: {
    title: 'New reel',
    body: 'A business you saved posted a new reel',
  },
  GAMIFICATION_LEVEL_UP: {
    title: 'Level up!',
    body: 'Congratulations! You have reached a new level',
  },
  NEED_CREATED_NEARBY: {
    title: 'New need in your area',
    body: 'Someone nearby needs a service in your category',
  },
  NEED_FEEDBACK_REQUEST: {
    title: 'How did it go with your request?',
    body: 'Tell us if you were contacted or found help for your need.',
  },
  NEED_REVIEW_REQUEST: {
    title: '⭐ How did it go?',
    body: 'Your Need was completed. Share your experience to help other CITY NEEDS users.',
  },
  OFFER_CREATED: {
    title: 'New offer',
    body: 'You received a new offer for your need',
  },
  OFFER_ACCEPTED: {
    title: 'Offer accepted',
    body: 'Your offer has been accepted',
  },
  CHAT_MESSAGE: {
    title: 'New message',
    body: 'You have a new message',
  },
  BUSINESS_TRIAL_EXPIRED: {
    title: 'Business trial expired',
    body: 'Your business trial has expired.',
  },
  BUSINESS_VERIFICATION_APPROVED: {
    title: 'Business verified',
    body: 'Your business verification has been approved.',
  },
};
