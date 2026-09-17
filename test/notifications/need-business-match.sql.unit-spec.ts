import { Prisma } from '@prisma/client';

import { buildAnyTermMatchSql } from '../../src/modules/business/public/sql/fragments/related-search.sql';
import { buildNeedBusinessMatchSql } from '../../src/modules/notifications/need-business-match.sql';

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

describe('buildNeedBusinessMatchSql', () => {
  it('is the plain category comparison when there are no related terms', () => {
    const sql = buildNeedBusinessMatchSql(Prisma.sql`${'cat-1'}`, {
      terms: [],
      genericSearchTerms: ['services'],
    });

    expect(flat(sql.text)).toBe('b."categoryId" = $1');
    expect(sql.values).toEqual(['cat-1']);
  });

  it('treats blank terms as no terms', () => {
    const sql = buildNeedBusinessMatchSql(Prisma.raw('n2."categoryId"'), {
      terms: ['', '  '],
      genericSearchTerms: [],
    });

    expect(flat(sql.text)).toBe('b."categoryId" = n2."categoryId"');
  });

  it('ORs the category with exactly the match search uses for the same terms', () => {
    const related = { terms: ['basement finishing', 'drywall'], genericSearchTerms: ['services'] };

    const sql = buildNeedBusinessMatchSql(Prisma.raw('n2."categoryId"'), related, 'biz');
    const searchMatch = buildAnyTermMatchSql(related.terms, related.genericSearchTerms, 'biz')!;

    expect(flat(sql.text)).toBe(
      `(biz."categoryId" = n2."categoryId" OR ${flat(searchMatch.text)})`,
    );
    expect(sql.values).toEqual(searchMatch.values);
  });
});
