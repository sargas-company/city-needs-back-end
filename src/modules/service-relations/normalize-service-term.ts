import pluralize from 'pluralize';
import { MIN_SEARCH_TERM_LENGTH } from 'src/common/utils/normalize-search-term.util';

/**
 * Brings a dictionary term ("Basement  Renovation") or a search phrase to one
 * comparable form ("basement renovation").
 *
 * The split rule and the length threshold mirror `tokenizeSearch`
 * (`src/modules/business/public/query/tokenize-search.ts`): a word the query
 * tokenizer drops can never be matched, so it is dropped from stored terms too.
 * Terms are phrases, so the surviving words are kept in order and joined by a
 * single space. An empty result means "nothing matchable".
 *
 * Both sides — what the admin saves and what the user types — go through this
 * same function, which is what lets the lookup be a plain string comparison.
 */
export function normalizeServiceTerm(raw: string): string {
  return raw
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= MIN_SEARCH_TERM_LENGTH)
    .join(' ');
}

/**
 * A normalized term with every word in singular form, so "basement renovations"
 * and "basement renovation" compare equal.
 *
 * Only for comparing, never for storing: the admin's spelling is kept, and two
 * stored terms differing only in number stay two rows. `pluralize` leaves
 * uncountable words ("news", "glass", "business") alone; a wrong singular
 * ("lens" -> "len") is harmless because both sides of a comparison get the same one.
 */
export function singularizeServiceTerm(term: string): string {
  return term
    .split(' ')
    .map((word) => pluralize.singular(word))
    .join(' ');
}

/**
 * Whether `term` occurs in `phrase` as a whole-word run: "basement" and
 * "basement renovation" are in "old basement renovation", "base" is not.
 * Both arguments must already be normalized; to ignore grammatical number, pass
 * both through `singularizeServiceTerm` as well.
 */
export function phraseContainsTerm(phrase: string, term: string): boolean {
  return ` ${phrase} `.includes(` ${term} `);
}
