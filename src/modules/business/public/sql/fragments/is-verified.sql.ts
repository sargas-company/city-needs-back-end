import { Prisma } from '@prisma/client';

/**
 * Builds SQL expression for checking if a business has an approved verification.
 *
 * Verified = latest (or any) BusinessVerification row for the business has status APPROVED.
 * Display-only — never used in ORDER BY/cursor (mirrors isPremium/isSaved treatment).
 *
 * Usage in SQL builder:
 * ```
 * SELECT
 *   b.id,
 *   ${buildIsVerifiedSql('b')} AS "isVerified"
 * FROM businesses b
 * ```
 */
export function buildIsVerifiedSql(businessAlias: string): Prisma.Sql {
  const alias = Prisma.raw(businessAlias);

  return Prisma.sql`
    EXISTS (
      SELECT 1 FROM business_verifications bv
      WHERE bv."businessId" = ${alias}.id
        AND bv.status = 'APPROVED'
    )
  `;
}
