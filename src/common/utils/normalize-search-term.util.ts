export const MIN_SEARCH_TERM_LENGTH = 3;

/**
 * Turns the raw textarea text (or an array of lines) from the admin panel into
 * terms that can actually match a search token.
 *
 * The split rule and the length threshold intentionally mirror `tokenizeSearch`
 * (`src/modules/business/public/query/tokenize-search.ts`): a stored term that
 * doesn't survive the query tokenizer could never be matched, so saving it would
 * silently do nothing. Anything that doesn't survive is dropped without an
 * error — the caller gets back the list that was actually stored.
 */
export function parseSearchTerms(input: string | string[]): string[] {
  const text = Array.isArray(input) ? input.join('\n') : input;

  const terms = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length >= MIN_SEARCH_TERM_LENGTH);

  return Array.from(new Set(terms)).sort();
}
