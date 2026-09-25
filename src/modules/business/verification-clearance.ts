import { BusinessVerificationStatus, Prisma } from '@prisma/client';

/**
 * Whether the business has what a category that requires verification asks for: an approved
 * verification, or an admin's move into such a category, which counts in its place
 * (`Business.verificationWaivedAt`).
 *
 * The one question app access, billing and category moves all ask. Only the "Verified" badge
 * asks the narrower one -- an approved verification -- since a waiver checks no documents.
 */
export async function hasVerificationClearance(
  db: Prisma.TransactionClient,
  businessId: string,
): Promise<boolean> {
  const cleared = await db.business.count({
    where: {
      id: businessId,
      OR: [
        { verificationWaivedAt: { not: null } },
        { verifications: { some: { status: BusinessVerificationStatus.APPROVED } } },
      ],
    },
  });

  return cleared > 0;
}
