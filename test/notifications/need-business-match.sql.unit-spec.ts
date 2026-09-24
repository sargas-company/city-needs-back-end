import { Prisma } from '@prisma/client';

import { buildAnyTermMatchSql } from '../../src/modules/business/public/sql/fragments/related-search.sql';
import { buildNeedBusinessMatchSql } from '../../src/modules/notifications/need-business-match.sql';

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

const categoryMatch = (alias: string, needCategory: string, needCategory2 = needCategory) =>
  flat(`EXISTS (
    SELECT 1
    FROM business_categories bc
    JOIN categories c ON c.id = bc."categoryId"
    WHERE bc."businessId" = ${alias}."id"
      AND (c.id = ${needCategory} OR c."parentId" = ${needCategory2})
  )`);

describe('buildNeedBusinessMatchSql', () => {
  it('matches the need category or its subcategories among all business categories', () => {
    const sql = buildNeedBusinessMatchSql(Prisma.sql`${'cat-1'}`, {
      terms: [],
      genericSearchTerms: ['services'],
    });

    expect(flat(sql.text)).toBe(categoryMatch('b', '$1', '$2'));
    expect(sql.values).toEqual(['cat-1', 'cat-1']);
  });

  it('treats blank terms as no terms', () => {
    const sql = buildNeedBusinessMatchSql(Prisma.raw('n2."categoryId"'), {
      terms: ['', '  '],
      genericSearchTerms: [],
    });

    expect(flat(sql.text)).toBe(categoryMatch('b', 'n2."categoryId"'));
  });

  it('ORs the category with exactly the match search uses for the same terms', () => {
    const related = { terms: ['basement finishing', 'drywall'], genericSearchTerms: ['services'] };

    const sql = buildNeedBusinessMatchSql(Prisma.raw('n2."categoryId"'), related, 'biz');
    const searchMatch = buildAnyTermMatchSql(related.terms, related.genericSearchTerms, 'biz')!;

    expect(flat(sql.text)).toBe(
      `(${categoryMatch('biz', 'n2."categoryId"')} OR ${flat(searchMatch.text)})`,
    );
    expect(sql.values).toEqual(searchMatch.values);
  });
});
