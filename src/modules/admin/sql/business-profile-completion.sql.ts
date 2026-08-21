/**
 * Profile completion for the business activity report.
 *
 * Not stored in the database — it is a pure function of the business row and its
 * related tables, recomputed on every report query. Nine checks, equal weight,
 * rounded to whole percents.
 *
 * This is the single place the checklist lives: changing what counts as a
 * "complete" profile is a change here and nowhere else.
 *
 *  1. Logo
 *  2. Non-empty description
 *  3. Phone
 *  4. Email
 *  5. Address row
 *  6. Location row
 *  7. At least one business hours row for a day the business is open
 *  8. At least one service
 *  9. Video business card OR at least one active reel
 */
export const PROFILE_COMPLETION_CHECKS_COUNT = 9;

/**
 * Builds the SQL expression yielding a 0..100 integer.
 *
 * @param businessAlias alias of the business row in the surrounding query
 *                      (must expose the raw `businesses` columns `id`, `logo`,
 *                      `description`, `phone`, `email` — note `logo`, not `logoId`)
 */
export function buildProfileCompletionSql(businessAlias: string): string {
  const b = `"${businessAlias}"`;

  const checks = [
    // NB: Prisma's `logoId` is `@map("logo")` — the physical column is `logo`.
    `${b}.logo IS NOT NULL`,
    `length(trim(coalesce(${b}.description, ''))) > 0`,
    `length(trim(coalesce(${b}.phone, ''))) > 0`,
    `length(trim(coalesce(${b}.email, ''))) > 0`,
    `EXISTS (SELECT 1 FROM addresses pc_a WHERE pc_a."businessId" = ${b}.id)`,
    `EXISTS (SELECT 1 FROM locations pc_l WHERE pc_l."businessId" = ${b}.id)`,
    `EXISTS (SELECT 1 FROM business_hours pc_bh WHERE pc_bh."businessId" = ${b}.id AND pc_bh."isClosed" = false)`,
    `EXISTS (SELECT 1 FROM business_services pc_bs WHERE pc_bs."businessId" = ${b}.id)`,
    `EXISTS (SELECT 1 FROM business_videos pc_bv WHERE pc_bv."businessId" = ${b}.id)` +
      ` OR EXISTS (SELECT 1 FROM reels pc_r WHERE pc_r."businessId" = ${b}.id AND pc_r.status = 'ACTIVE')`,
  ];

  const sum = checks.map((check) => `(CASE WHEN ${check} THEN 1 ELSE 0 END)`).join('\n      + ');

  return `ROUND(
      (
        ${sum}
      )::numeric * 100 / ${PROFILE_COMPLETION_CHECKS_COUNT}
    )::int`;
}
