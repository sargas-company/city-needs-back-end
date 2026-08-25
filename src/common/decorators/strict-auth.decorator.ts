import { SetMetadata } from '@nestjs/common';

export const STRICT_AUTH_KEY = 'strictAuth';

/**
 * Opts a route into `checkRevoked` token verification.
 *
 * The default path verifies the ID token's signature against Firebase's cached public keys — no
 * network call per request. `checkRevoked` adds a round-trip to Firebase on every request, which
 * makes Firebase's availability a hard dependency of ours: a transient outage turns every request
 * into a 401, and clients read that as a dead session.
 *
 * Revocation is still detected — by the client, whose SDK refreshes the token on every foreground —
 * just not within the ID token's remaining lifetime (≤1h). Use this decorator where that window is
 * unacceptable: account deletion, password-change notification, billing.
 */
export const StrictAuth = () => SetMetadata(STRICT_AUTH_KEY, true);
