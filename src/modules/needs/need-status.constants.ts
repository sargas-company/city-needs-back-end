import { NeedStatus } from '@prisma/client';

/**
 * Statuses where the need is still looking for a business: it counts against the
 * per-user open-needs limit, shows up in the business feed and accepts new offers.
 * Everything that used to check `status === OPEN` must check membership here instead.
 */
export const NEED_ACTIVE_STATUSES: NeedStatus[] = [
  NeedStatus.OPEN,
  NeedStatus.MATCHED,
  NeedStatus.BUSINESS_RESPONDED,
];

/**
 * IN_PROGRESS is not active (no new offers), but the user may still walk away from it.
 */
export const NEED_CANCELLABLE_STATUSES: NeedStatus[] = [
  ...NEED_ACTIVE_STATUSES,
  NeedStatus.IN_PROGRESS,
];

/**
 * How long a need may sit in IN_PROGRESS before the expiration cron completes it
 * automatically, so accepted-but-never-confirmed needs do not hang forever.
 */
export const NEED_AUTO_COMPLETE_DAYS = Number(process.env.NEED_AUTO_COMPLETE_DAYS ?? 7);
