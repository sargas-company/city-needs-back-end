import { UserRole } from '@prisma/client';

/** Header the client sends on every request to say which mode the UI is currently in. */
export const ACCOUNT_MODE_HEADER = 'x-account-mode';

export type AccountMode = 'user' | 'business';

/**
 * Reads the mode out of a raw header value.
 *
 * Anything we don't recognise — a missing header, an array, garbage — is `null`, which means
 * "no opinion" and leaves the account role untouched. Old builds in the stores send no header
 * at all and must keep behaving exactly as before.
 */
export function parseAccountMode(raw: unknown): AccountMode | null {
  const value: unknown = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;

  const normalized = value.trim().toLowerCase();
  return normalized === 'user' || normalized === 'business' ? normalized : null;
}

/**
 * The role a request is *acting as*, as opposed to the role the account has.
 *
 * A business owner can flip the mobile app into user mode and behave like an ordinary customer:
 * post a need, accept an offer, chat with a business. Mode is a per-request client signal, not a
 * column — the same account may be in business mode on a phone and user mode on a tablet.
 *
 * Two properties this must never lose:
 * - the header can only ever *narrow* access. An `END_USER` sending `X-Account-Mode: business`
 *   stays `END_USER`; the only downgrade is `BUSINESS_OWNER` -> `END_USER`.
 * - no header means the effective role equals the account role, so clients that predate the
 *   feature are unaffected.
 *
 * `ADMIN` is deliberately untouched.
 */
export function resolveEffectiveRole(
  role: UserRole | null,
  mode: AccountMode | null,
): UserRole | null {
  if (role !== UserRole.BUSINESS_OWNER) return role;
  return mode === 'user' ? UserRole.END_USER : UserRole.BUSINESS_OWNER;
}
