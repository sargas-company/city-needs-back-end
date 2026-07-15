import { Prisma } from '@prisma/client';

/**
 * Builds SQL expression for checking if a business ranks as Premium.
 *
 * Premium = real paid subscription (ACTIVE/TRIALING, or PAST_DUE within
 * grace period) OR still inside an active launch-program trial.
 * Mirrors BillingService.getBusinessPlan(), expressed as SQL so it can be
 * evaluated across many businesses at once instead of per-business calls.
 *
 * Usage in SQL builder:
 * ```
 * SELECT
 *   b.id,
 *   ${buildIsPremiumSql('b', BILLING_GRACE_PERIOD_DAYS)} AS "isPremium"
 * FROM businesses b
 * ```
 */
export function buildIsPremiumSql(businessAlias: string, graceDays: number): Prisma.Sql {
  const alias = Prisma.raw(businessAlias);

  return Prisma.sql`
    (
      ${alias}."launchProgramStatus" = 'ACTIVE'
      OR EXISTS (
        SELECT 1 FROM billing_subscriptions bs
        WHERE bs."businessId" = ${alias}.id
          AND (
            bs.status IN ('ACTIVE', 'TRIALING')
            OR (
              bs.status = 'PAST_DUE'
              AND bs."currentPeriodEndAt" + make_interval(days => ${graceDays}) >= NOW()
            )
          )
      )
    )
  `;
}
