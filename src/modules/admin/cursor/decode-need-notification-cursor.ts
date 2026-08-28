import { BadRequestException } from '@nestjs/common';
import { NeedNotificationStatus } from '@prisma/client';

import { AdminNeedNotificationCursor } from './admin-cursor.types';

/**
 * `status` is validated against the enum, not just against `typeof === 'string'`: it goes back
 * into the query as a filter value, and an unknown member would make Prisma throw a 500 where the
 * caller deserves a 400.
 */
export function decodeNeedNotificationCursor(rawCursor: string): AdminNeedNotificationCursor {
  try {
    const json = Buffer.from(rawCursor, 'base64').toString('utf8');
    const decoded = JSON.parse(json);

    if (
      !decoded ||
      typeof decoded.businessName !== 'string' ||
      typeof decoded.businessId !== 'string' ||
      !Object.values(NeedNotificationStatus).includes(decoded.status)
    ) {
      throw new Error('Invalid cursor structure');
    }

    return decoded;
  } catch {
    throw new BadRequestException('Invalid cursor');
  }
}
