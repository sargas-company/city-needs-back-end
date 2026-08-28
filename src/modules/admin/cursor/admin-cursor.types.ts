import { NeedNotificationStatus } from '@prisma/client';

export interface AdminBusinessCursor {
  createdAt: string; // ISO string
  id: string;
}

/**
 * Position inside one need's delivery log, which is ordered `status desc, business.name asc`.
 *
 * Carries all three sort keys because keyset pagination can only resume from a position it can
 * compare in full. `businessName` is not unique — two businesses may share a name — so
 * `businessId` rides along as the tie-breaker; without it a page boundary landing between two
 * same-named businesses would drop or repeat a row.
 */
export interface AdminNeedNotificationCursor {
  status: NeedNotificationStatus;
  businessName: string;
  businessId: string;
}
