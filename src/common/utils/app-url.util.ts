import { BadRequestException } from '@nestjs/common';

/**
 * Normalizes APP_URL for use as a base of a generated link.
 *
 * Firebase rejects a continue URL whose path contains a double slash
 * (see firebase-admin `validator.isURL`), so a trailing slash in APP_URL turns
 * `${APP_URL}/password-reset-success` into an `auth/invalid-continue-uri` error.
 */
export const resolveAppUrl = (raw?: string): string => {
  const appUrl = raw?.trim().replace(/\/+$/, '');

  if (!appUrl) {
    throw new BadRequestException('APP_URL is not configured');
  }

  return appUrl;
};
