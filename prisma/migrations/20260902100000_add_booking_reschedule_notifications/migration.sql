-- AlterEnum
-- Notification types for the reschedule flow: the business proposes another time,
-- the customer accepts or declines it.
ALTER TYPE "NotificationType" ADD VALUE 'BOOKING_RESCHEDULE_PROPOSED';
ALTER TYPE "NotificationType" ADD VALUE 'BOOKING_RESCHEDULE_ACCEPTED';
ALTER TYPE "NotificationType" ADD VALUE 'BOOKING_RESCHEDULE_DECLINED';
