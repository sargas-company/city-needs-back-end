import { BadRequestException, ConflictException } from '@nestjs/common';
import { BusinessVerificationStatus, Prisma } from '@prisma/client';
import { buildNeedReceivedInCategorySql } from 'src/modules/admin/sql/needs-received-in-category.sql';
import { BusinessVerificationNextAction } from 'src/modules/auth/dto/auth-me.dto';
import {
  BusinessCategorySelection,
  PrimaryBusinessCategory,
  resolveBusinessCategorySelection,
} from 'src/modules/categories/business-category-selection';
import { REALTORS_CATEGORY_SLUG } from 'src/modules/categories/categories.constants';

import type { NeedsReceivedBusinessSql } from 'src/modules/admin/sql/needs-received-in-category.sql';

/**
 * When a business in a category that requires verification loses the right to use the app
 * without it. A category without a grace period gives no grace at all -- the deadline is now.
 */
export function verificationGraceDeadlineFor(
  category: Pick<PrimaryBusinessCategory, 'requiresVerification' | 'gracePeriodHours'>,
  now: Date = new Date(),
): Date | null {
  if (!category.requiresVerification) return null;
  if (category.gracePeriodHours === null) return now;
  return new Date(now.getTime() + category.gracePeriodHours * 60 * 60 * 1000);
}

export interface BusinessCategoryChange {
  /** The primary category after the call; its slug decides the realtor price rule. */
  primary: PrimaryBusinessCategory;
  /** Every category the business now sits in, the primary first. */
  categoryIds: string[];
  /** False when the request repeated the current selection and nothing was written. */
  changed: boolean;
}

export interface ChangeBusinessCategoriesOptions {
  /**
   * Let the business into a category that requires verification without an approved one. Only
   * the admin may do that. Everyone else gets 409 CATEGORY_REQUIRES_VERIFICATION and asks for
   * the move through a verification request (`requestedCategoryId`), which applies it on
   * approval.
   */
  allowUnverified?: boolean;
}

/**
 * Moves an existing business to another set of categories. Shared by the owner's profile edit,
 * the admin and the approval of a verification that carries a requested category, so all of
 * them end in the same state.
 *
 * A new primary category that requires verification needs an approved one (see
 * `ChangeBusinessCategoriesOptions.allowUnverified`). Otherwise the business would sit in a
 * category whose documents nobody checked, while billing refuses it for the same reason.
 *
 * Verification is never reset: an approved one stays approved whatever the new category, and
 * `BusinessVerification` rows are not touched. Only the grace deadline follows the primary
 * category:
 * - into a category that requires verification from one that did not: a deadline from the new
 *   category's grace period, unless the business already holds an approved verification (so
 *   in practice only when the admin moves an unverified business);
 * - into a category that does not require it: no deadline;
 * - between two categories that both require it: the running deadline is kept.
 *
 * `business_categories` is rewritten whole, so no row of the previous selection survives, and
 * `categoriesChangedAt` is stamped: needs the business was told about under its old categories
 * then read as CATEGORY_MISMATCH rather than SERVICE_MISMATCH (see `resolveNeedAvailability`).
 *
 * A new primary category also restarts `primaryCategorySince`, after the needs the business
 * received through the old one are copied to `need_business_exposures` (see
 * `preserveNeedsReceivedInPrimary`). Additional categories need no copy: their needs are
 * recorded there as they are matched.
 */
export async function changeBusinessCategories(
  tx: Prisma.TransactionClient,
  business: { id: string; categoryId: string; verificationGraceDeadlineAt: Date | null },
  primaryCategoryId: string,
  additionalCategoryIds: readonly string[] = [],
  options: ChangeBusinessCategoriesOptions = {},
): Promise<BusinessCategoryChange> {
  const { primary, categoryIds } = await resolveBusinessCategorySelection(
    tx,
    primaryCategoryId,
    additionalCategoryIds,
  );

  const current = await tx.businessCategory.findMany({
    where: { businessId: business.id },
    select: { categoryId: true },
  });
  const currentIds = new Set(current.map((row) => row.categoryId));
  const primaryChanged = primary.id !== business.categoryId;
  const changed =
    primaryChanged ||
    currentIds.size !== categoryIds.length ||
    categoryIds.some((id) => !currentIds.has(id));

  if (!changed) return { primary, categoryIds, changed };

  if (primaryChanged && primary.requiresVerification && !options.allowUnverified) {
    await assertApprovedVerification(tx, business.id, primary.id);
  }

  const now = new Date();
  const data: Prisma.BusinessUncheckedUpdateInput = { categoriesChangedAt: now };

  if (primaryChanged) {
    // Before the update: the copy reads the old primary and its start off the business row.
    await preserveNeedsReceivedInPrimary(tx, business.id);

    data.categoryId = primary.id;
    data.primaryCategorySince = now;
    data.verificationGraceDeadlineAt = await resolveGraceDeadlineAfterMove(tx, business, primary);
  }

  await tx.business.update({ where: { id: business.id }, data });

  await tx.businessCategory.deleteMany({ where: { businessId: business.id } });
  await tx.businessCategory.createMany({
    data: categoryIds.map((categoryId) => ({ businessId: business.id, categoryId })),
  });

  return { primary, categoryIds, changed };
}

/**
 * Checks the categories carried by a verification request against the rules the move itself
 * will face on approval, so an approved request can actually be applied. Throws 400.
 *
 * Only the price needs a check of its own: the profile edit enforces it outside
 * `changeBusinessCategories`, and on approval there is no request to take a price from.
 */
export async function resolveRequestedCategories(
  tx: Prisma.TransactionClient,
  business: { price: number | null },
  primaryCategoryId: string,
  additionalCategoryIds: readonly string[] = [],
): Promise<BusinessCategorySelection> {
  const selection = await resolveBusinessCategorySelection(
    tx,
    primaryCategoryId,
    additionalCategoryIds,
  );

  if (business.price === null && selection.primary.slug !== REALTORS_CATEGORY_SLUG) {
    throw new BadRequestException('Set a price before requesting this category');
  }

  return selection;
}

/** The business row in `preserveNeedsReceivedInPrimary`, still holding the old primary. */
const LEAVING_BUSINESS: NeedsReceivedBusinessSql = {
  id: Prisma.raw('b.id'),
  createdAt: Prisma.raw('b."createdAt"'),
  categoryId: Prisma.raw('b."categoryId"'),
  primaryCategorySince: Prisma.raw('b."primaryCategorySince"'),
  point: { lat: Prisma.raw('l.lat'), lng: Prisma.raw('l.lng') },
  serviceArea: {
    type: Prisma.raw('b."serviceAreaType"'),
    radiusKm: Prisma.raw('b."serviceRadiusKm"'),
  },
};

/**
 * Copies every need the admin activity report counts for the business through its current
 * primary category into `need_business_exposures`, so leaving the category does not erase them
 * from `needsReceived`: the report counts the category half against the primary alone, and only
 * from `primaryCategorySince`.
 *
 * The same predicate the report runs (`buildNeedReceivedInCategorySql`), author guard included,
 * so the copy is exactly what it counted -- no more, no less. `createdAt` is the first moment the
 * business could have seen the need; nothing reads it, it only keeps the column's meaning.
 * Pairs already there keep their row.
 */
async function preserveNeedsReceivedInPrimary(
  tx: Prisma.TransactionClient,
  businessId: string,
): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO need_business_exposures ("needId", "businessId", "createdAt")
    SELECT n.id, b.id, GREATEST(n."createdAt", b."createdAt", b."primaryCategorySince")
      FROM businesses b
      LEFT JOIN locations l ON l."businessId" = b.id
      JOIN needs n ON n."categoryId" = b."categoryId"
     WHERE b.id = ${businessId}
       AND n."userId" <> b."ownerUserId"
       AND ${buildNeedReceivedInCategorySql(LEAVING_BUSINESS)}
    ON CONFLICT DO NOTHING
  `;
}

async function resolveGraceDeadlineAfterMove(
  tx: Prisma.TransactionClient,
  business: { id: string; categoryId: string; verificationGraceDeadlineAt: Date | null },
  next: PrimaryBusinessCategory,
): Promise<Date | null> {
  if (!next.requiresVerification) return null;

  const previous = await tx.category.findUnique({
    where: { id: business.categoryId },
    select: { requiresVerification: true },
  });
  if (previous?.requiresVerification) return business.verificationGraceDeadlineAt;

  // Documents already approved elsewhere count here too: moving sections must not cost the
  // business its verified standing.
  const approved = await tx.businessVerification.count({
    where: { businessId: business.id, status: BusinessVerificationStatus.APPROVED },
  });
  if (approved > 0) return business.verificationGraceDeadlineAt;

  return verificationGraceDeadlineFor(next);
}

/**
 * Throws 409 CATEGORY_REQUIRES_VERIFICATION unless the business holds an approved verification.
 * `nextAction` follows its latest request, so the app can tell "send documents" from "wait for
 * the review" without a second call -- a pending request cannot be sent again.
 */
async function assertApprovedVerification(
  tx: Prisma.TransactionClient,
  businessId: string,
  categoryId: string,
): Promise<void> {
  const approved = await tx.businessVerification.count({
    where: { businessId, status: BusinessVerificationStatus.APPROVED },
  });
  if (approved > 0) return;

  const latest = await tx.businessVerification.findFirst({
    where: { businessId },
    orderBy: { createdAt: 'desc' },
    select: { status: true },
  });

  throw new ConflictException({
    errorCode: 'CATEGORY_REQUIRES_VERIFICATION',
    message: 'This category requires an approved business verification',
    nextAction: nextVerificationAction(latest?.status ?? null),
    verificationStatus: latest?.status ?? null,
    categoryId,
  });
}

function nextVerificationAction(
  latest: BusinessVerificationStatus | null,
): BusinessVerificationNextAction {
  switch (latest) {
    case BusinessVerificationStatus.PENDING:
      return BusinessVerificationNextAction.WAIT_REVIEW;
    case BusinessVerificationStatus.REJECTED:
    case BusinessVerificationStatus.RESUBMISSION:
      return BusinessVerificationNextAction.RESUBMIT;
    default:
      return BusinessVerificationNextAction.GO_TO_VERIFICATION;
  }
}
