import { parsePhoneNumberFromString } from 'libphonenumber-js';

/**
 * Numbers reach us without a country code (the app's input mask hardcodes +1), so parsing
 * needs a region to fall back on. The product is Canada-only today; revisit if that changes.
 */
export const DEFAULT_PHONE_REGION = 'CA';

/**
 * Canonical storage format for `users.phone`: E.164 digits WITHOUT the leading '+'
 * ('13062036190'). That is exactly what the mobile app sends — it strips every non-digit
 * before every request — so keeping the '+' off avoids a forced client release.
 *
 * Accepts anything a human or an importer might produce: '+13062036190', '13062036190',
 * '3062036190', '+1 (306) 203-6190', '  13062036190  '. Returns null for blank input and
 * for anything unparseable — callers must decide what that means, this never throws.
 *
 * Idempotent: normalizePhone(normalizePhone(x)) === normalizePhone(x).
 */
export function normalizePhone(input: string | null | undefined): string | null {
  const trimmed = input?.trim();
  if (!trimmed) return null;

  try {
    const parsed = parsePhoneNumberFromString(trimmed, DEFAULT_PHONE_REGION);

    // isPossible(), not isValid(): real rows in our database (e.g. '14563457356', '1234567890')
    // carry unassigned NANP area codes, so isValid() would reject numbers the API accepts today.
    return parsed?.isPossible() ? parsed.number.slice(1) : null;
  } catch {
    // The library throws ParseError on some malformed inputs.
    return null;
  }
}
