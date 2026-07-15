import { Business, LaunchProgramSetting } from '@prisma/client';

/**
 * Utilities for the Launch Program logic.
 * These are pure functions to ensure they are easily testable and predictable.
 */

/**
 * Computes the date when the free period ends.
 *
 * The baseline is the later of the business activation date and the program start
 * date. Businesses activated before this feature existed have no `activatedAt`
 * (never set), so `createdAt` is used instead — this reproduces the exact trial
 * math they were already running under, so nothing changes for them.
 */
export function computeFreeEndsAt(
  activatedAt: Date | null,
  createdAt: Date,
  startedAt: Date | null,
  freePeriodMonths: number,
): Date {
  const activationBaseline = activatedAt ?? createdAt;
  const baseline = startedAt && startedAt > activationBaseline ? startedAt : activationBaseline;

  const endsAt = new Date(baseline);
  endsAt.setMonth(endsAt.getMonth() + freePeriodMonths);

  return endsAt;
}

export interface LaunchProgramBusiness extends Partial<Business> {
  id: string;
  createdAt: Date;
  activatedAt: Date | null;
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
    business.activatedAt,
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
  status: 'ACTIVE' | 'LOCKED' | 'FREE';
  opportunitiesProgress: number;
  opportunitiesTarget: number;
  opportunitiesRemaining: number;
  freeDaysRemaining: number | null;
  freeEndsAt: string | null;
}

/**
 * build and object that contains current business status and
 * its free period information.
 */

export function buildDisplayState(
  business: LaunchProgramBusiness & { launchProgramStatus: 'ACTIVE' | 'LOCKED' | 'FREE' },
  settings: LaunchProgramSetting,
  now: Date,
): LaunchProgramDisplay {
  let freeDaysRemaining: number | null = null;
  let freeEndsAtIso: string | null = null;

  // While still FREE, the trial hasn't started yet — no countdown to show.
  if (business.launchProgramStatus !== 'FREE') {
    const freeEndsAt = computeFreeEndsAt(
      business.activatedAt,
      business.createdAt,
      settings.startedAt,
      settings.freePeriodMonths,
    );

    const diffTime = freeEndsAt.getTime() - now.getTime();
    freeDaysRemaining = Math.max(0, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));
    freeEndsAtIso = freeEndsAt.toISOString();
  }

  return {
    status: business.launchProgramStatus,
    opportunitiesProgress: business.acceptedOffersCount,
    opportunitiesTarget: settings.opportunitiesTarget,
    opportunitiesRemaining: Math.max(
      0,
      settings.opportunitiesTarget - business.acceptedOffersCount,
    ),
    freeDaysRemaining,
    freeEndsAt: freeEndsAtIso,
  };
}
