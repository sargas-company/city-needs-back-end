/**
 * Splits a free-text search phrase into individual keywords for matching.
 *
 * Deliberately avoids a curated stop-word list (e.g. English "a", "the",
 * "need") — that would silently break search flow for all languages or for short
 * filler words the list doesn't happen to cover. Filtering is
 * purely structural: split on non-letter/non-digit runs (Unicode-aware, so
 * it works for any script) and drop only very short tokens, since function
 * words tend to be short across most languages.
 */
export function tokenizeSearch(raw: string): string[] {
  const trimmed = raw.trim();

  const tokens = Array.from(
    new Set(
      trimmed
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((token) => token.length >= 3),
    ),
  );

  return tokens.length > 0 ? tokens : [trimmed];
}
