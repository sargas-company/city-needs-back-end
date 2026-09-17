import { buildRelatedSearchSql } from 'src/modules/business/public/sql/fragments/related-search.sql';
import { buildServiceSearchSql } from 'src/modules/business/public/sql/fragments/service-search.sql';

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

// One token matched against the three fields binds three values: the ILIKE
// pattern and the `<%` operand for `b.name`, `s.name`, `c.title`.
const tokenValues = (token: string) => [
  `%${token}%`,
  token,
  `%${token}%`,
  token,
  `%${token}%`,
  token,
];

describe('buildRelatedSearchSql', () => {
  it('matches nothing when there are no terms, instead of dropping the filter', () => {
    expect(flat(buildRelatedSearchSql({ terms: [] }).text)).toBe('AND FALSE');
    expect(flat(buildRelatedSearchSql({ terms: ['', '   '], excludeIds: ['b1'] }).text)).toBe(
      'AND FALSE',
    );
  });

  it('ORs terms together and ANDs the words inside one term', () => {
    const sql = buildRelatedSearchSql({ terms: ['basement finishing', 'drywall'] });

    expect(sql.values).toEqual([
      ...tokenValues('basement'),
      ...tokenValues('finishing'),
      ...tokenValues('drywall'),
    ]);

    const text = flat(sql.text);
    // Two term groups joined by OR, the first group's two tokens joined by AND.
    expect(text.match(/\) OR \(\(/g)).toHaveLength(1);
    expect(text.match(/\) AND \(/g)).toHaveLength(1);
    expect(text).not.toContain('NOT IN');
  });

  it('matches a single term exactly like the exact search matches that phrase', () => {
    const related = buildRelatedSearchSql({
      terms: ['cleaning services'],
      genericSearchTerms: ['services'],
    });
    const exact = buildServiceSearchSql({
      search: 'cleaning services',
      searchTokens: ['cleaning', 'services'],
      genericSearchTerms: ['services'],
    } as Parameters<typeof buildServiceSearchSql>[0]);

    expect(related.values).toEqual(exact.values);
    expect(flat(related.text)).toBe(`AND (${flat(exact.text).replace(/^AND /, '')})`);
  });

  it('drops generic words inside a term, unless the term is only generic words', () => {
    const sql = buildRelatedSearchSql({
      terms: ['cleaning services', 'services'],
      genericSearchTerms: ['services'],
    });

    expect(sql.values).toEqual([...tokenValues('cleaning'), ...tokenValues('services')]);
  });

  it('does not repeat a condition for terms with the same words', () => {
    const sql = buildRelatedSearchSql({ terms: ['tile repair', 'repair tile', 'tile repair'] });

    expect(sql.values).toEqual([...tokenValues('tile'), ...tokenValues('repair')]);
  });

  it('excludes already shown ids as bound parameters, once each', () => {
    const sql = buildRelatedSearchSql(
      { terms: ['drywall'], excludeIds: ['id-1', 'id-2', 'id-1'] },
      'biz',
    );

    expect(flat(sql.text)).toContain('AND biz.id NOT IN ($7,$8)');
    expect(sql.values).toEqual([...tokenValues('drywall'), 'id-1', 'id-2']);
  });
});
