import { Business, LaunchProgramSetting } from '@prisma/client';

/**
 * Utilities for the Launch Program logic.
 * These are pure functions to ensure they are easily testable and predictable.
 */

/**
 * Computes the date when the free period ends.
 *
 * The baseline is the later of the business creation date and the program start date.
 * This ensures that existing businesses get the full period starting from the
 * program launch, while new businesses start their period upon registration.
 *
 */
export function computeFreeEndsAt(
  createdAt: Date,
  startedAt: Date | null,
  freePeriodMonths: number,
): Date {
  const baseline = startedAt && startedAt > createdAt ? startedAt : createdAt;

  const endsAt = new Date(baseline);
  endsAt.setMonth(endsAt.getMonth() + freePeriodMonths);

  return endsAt;
}

export interface LaunchProgramBusiness extends Partial<Business> {
  id: string;
  createdAt: Date;
  acceptedOffersCount: number;
}

/**
 * computes if business should be locked due to the trial period expiration,
 * or reaching the target number of opportunities.
 */

export function shouldLock(
  business: LaunchProgramBusiness,
  settings: LaunchProgramSetting,
  now: Date,
): boolean {
  const endsAt = computeFreeEndsAt(
    business.createdAt,
    settings.startedAt,
    settings.freePeriodMonths,
  );

  return (
    settings.enabled &&
    settings.autoTrigger &&
    (business.acceptedOffersCount >= settings.opportunitiesTarget || now >= endsAt)
  );
}

export interface LaunchProgramDisplay {
  status: 'ACTIVE' | 'LOCKED';
  opportunitiesProgress: number;
  opportunitiesTarget: number;
  opportunitiesRemaining: number;
  freeDaysRemaining: number;
  freeEndsAt: string;
}

/**
 * build and object that contains current business status and
 * its free period information.
 */

export function buildDisplayState(
  business: LaunchProgramBusiness & { launchProgramStatus: 'ACTIVE' | 'LOCKED' },
  settings: LaunchProgramSetting,
  now: Date,
): LaunchProgramDisplay {
  const freeEndsAt = computeFreeEndsAt(
    business.createdAt,
    settings.startedAt,
    settings.freePeriodMonths,
  );

  const diffTime = freeEndsAt.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  return {
    status: business.launchProgramStatus,
    opportunitiesProgress: business.acceptedOffersCount,
    opportunitiesTarget: settings.opportunitiesTarget,
    opportunitiesRemaining: Math.max(
      0,
      settings.opportunitiesTarget - business.acceptedOffersCount,
    ),
    freeDaysRemaining: Math.max(0, diffDays),
    freeEndsAt: freeEndsAt.toISOString(),
  };
}
