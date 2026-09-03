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

/**
 * Statuses in which a booking holds its slot, as a SQL literal list.
 *
 * RESCHEDULE_PROPOSED keeps the ORIGINAL startAt / endAt reserved: the proposed time is
 * stored separately and a declined proposal falls back to the original slot, so that slot
 * must not be handed to anybody else in the meantime.
 */
export const BOOKING_OCCUPYING_STATUSES_SQL = `'CONFIRMED', 'PENDING', 'RESCHEDULE_PROPOSED'`;

export const bookingConfig = {
  slotStepMinutes: Number(process.env.BOOKING_SLOT_STEP_MINUTES ?? 10),
  bufferMinutes: Number(process.env.BOOKING_BUFFER_MINUTES ?? 10),
  cancelMinutesBeforeStart: Number(process.env.BOOKING_CANCEL_MINUTES_BEFORE_START ?? 10),
};
