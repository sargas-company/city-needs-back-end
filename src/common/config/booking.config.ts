// src/common/config/booking.config.ts

export interface BookingReminderEntry {
  key: string;
  offsetMs: number;
}

export const BOOKING_REMINDER_CONFIG: BookingReminderEntry[] = [
  { key: '24h', offsetMs: 24 * 60 * 60 * 1000 },
  { key: '1h', offsetMs: 60 * 60 * 1000 },
  { key: '10m', offsetMs: 10 * 60 * 1000 },
];

export const bookingConfig = {
  slotStepMinutes: Number(process.env.BOOKING_SLOT_STEP_MINUTES ?? 10),
  bufferMinutes: Number(process.env.BOOKING_BUFFER_MINUTES ?? 10),
  cancelMinutesBeforeStart: Number(process.env.BOOKING_CANCEL_MINUTES_BEFORE_START ?? 10),
};
