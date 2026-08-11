/**
 * Splits search tokens into the ones a business MUST match and the ones that are
 * too generic to filter on.
 *
 * `genericTerms` comes from the admin-managed table, passed down on the
 * normalized query rather than imported, so the SQL layer stays synchronous.
 *
 * `tokenizeSearch` already lowercases, but its fallback branch returns the raw
 * phrase untouched, so compare case-insensitively here.
 */
export function partitionSearchTokens(
  tokens: string[],
  genericTerms: readonly string[],
): {
  required: string[];
  optional: string[];
} {
  const generic = new Set(genericTerms.map((term) => term.toLowerCase()));

  const required: string[] = [];
  const optional: string[] = [];

  for (const token of tokens) {
    if (generic.has(token.toLowerCase())) {
      optional.push(token);
    } else {
      required.push(token);
    }
  }

  // Every token was generic ("services", "best studio", ...). Requiring none of
  // them would match the entire table, so fall back to requiring all of them.
  if (required.length === 0) {
    return { required: optional, optional: [] };
  }

  return { required, optional };
}
