import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BusinessPublicService } from 'src/modules/business/public/business-public.service';
import { BusinessSort } from 'src/modules/business/public/dto/business-sort.enum';
import { GetBusinessesQueryDto } from 'src/modules/business/public/dto/get-businesses-query.dto';
import { NormalizedBusinessesQuery } from 'src/modules/business/public/query/normalize-businesses-query';
import { buildRelatedSearchSql } from 'src/modules/business/public/sql/fragments/related-search.sql';
import { buildSearchFilterSql } from 'src/modules/business/public/sql/fragments/search-filter.sql';
import { buildServiceSearchSql } from 'src/modules/business/public/sql/fragments/service-search.sql';

const ID_1 = 'cee78984-4c94-402b-8df8-d1ba094a5d0a';
const ID_2 = '31cdfb38-8d81-4ac1-a285-a72d9504dd71';
const ID_3 = '5b0f6f3c-2a8e-4c1a-9d3e-0f5b1f7a2c11';

const baseQuery = {
  sort: BusinessSort.POPULAR,
  hasExplicitSort: false,
  hasBestPrice: false,
  hasTopRated: false,
  genericSearchTerms: [],
  openNow: false,
  limit: 5,
} satisfies NormalizedBusinessesQuery;

const makeBusiness = (id: string) => ({
  id,
  name: `Business ${id}`,
  price: 100,
  ratingAvg: 4.5,
  ratingCount: 10,
  serviceOnSite: true,
  serviceInStudio: false,
  logo: null,
  address: { city: 'Saskatoon' },
  location: { lat: 52.13, lng: -106.67 },
  category: { id: 'category-1', title: 'Renovation', slug: 'renovation' },
});

describe('buildSearchFilterSql', () => {
  it('uses the related condition instead of the exact search when relatedSearch is set', () => {
    const relatedSearch = { terms: ['drywall'], excludeIds: [ID_1] };

    const sql = buildSearchFilterSql({ ...baseQuery, relatedSearch });

    expect(sql.text).toBe(buildRelatedSearchSql(relatedSearch).text);
    expect(sql.values).toEqual(buildRelatedSearchSql(relatedSearch).values);
  });

  it('keeps the exact search when relatedSearch is not set', () => {
    const query = { ...baseQuery, search: 'drywall', searchTokens: ['drywall'] };

    expect(buildSearchFilterSql(query).values).toEqual(buildServiceSearchSql(query).values);
  });
});

describe('BusinessPublicService.getBusinesses with relatedSearch', () => {
  const makeService = ({
    terms = ['drywall'],
    listResults = [] as Array<Record<string, unknown>[] | Error>,
  } = {}) => {
    // First call: the count query. Then the list, then the related list.
    const queryRaw = jest.fn().mockResolvedValueOnce([{ total: 1 }]);
    for (const result of listResults) {
      if (result instanceof Error) queryRaw.mockRejectedValueOnce(result);
      else queryRaw.mockResolvedValueOnce(result);
    }

    const findMany = jest
      .fn()
      .mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
        // Reversed on purpose: the cards must follow the builder's order, not the lookup's.
        Promise.resolve(where.id.in.map(makeBusiness).reverse()),
      );
    const getRelatedTerms = jest.fn().mockResolvedValue(terms);

    const service = new BusinessPublicService(
      { $queryRaw: queryRaw, business: { findMany } } as never,
      { shouldFallback: () => false } as never,
      {} as never,
      { getActiveTerms: jest.fn().mockResolvedValue(['services']) } as never,
      {} as never,
      { getRelatedTerms } as never,
      { getCategoryIdsWithDescendants: jest.fn() } as never,
    );

    return { service, queryRaw, getRelatedTerms };
  };

  const row = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    popularity: 1,
    isPremium: false,
    isVerified: false,
    isSaved: false,
    ...extra,
  });
  const relatedSql = (queryRaw: jest.Mock) => queryRaw.mock.calls[2][0] as Prisma.Sql;

  it('returns related cards in builder order, excluding the page, and counts them', async () => {
    const { service, queryRaw, getRelatedTerms } = makeService({
      listResults: [[row(ID_1)], [row(ID_2, { isPremium: true }), row(ID_3, { isSaved: true })]],
    });

    const response = await service.getBusinesses(
      { search: 'renovation', relatedSearch: 'Basement Renovation', limit: 5 },
      'user-1',
    );

    expect(getRelatedTerms).toHaveBeenCalledWith('Basement Renovation');
    expect(response.data.map((card) => (card as { id: string }).id)).toEqual([ID_1]);
    expect(response.related?.map((card) => [card.id, card.isPremium, card.isSaved])).toEqual([
      [ID_2, true, false],
      [ID_3, false, true],
    ]);
    expect(response.meta.totalCount).toBe(3);

    const sql = relatedSql(queryRaw);
    // POPULAR without coordinates, limit of 5 (+1 to detect a next page).
    expect(sql.text).toContain('popularity DESC');
    expect(sql.values).toContain(ID_1);
    expect(sql.values).toContain('%drywall%');
    expect(sql.values).toContain(6);
    // The user's own phrase is only the dictionary key, it is not matched itself.
    expect(sql.values).not.toContain('%basement%');
  });

  it('uses only the coordinates of the request, not its other filters', async () => {
    const { service, queryRaw } = makeService({ listResults: [[row(ID_1)], []] });

    await service.getBusinesses({
      categoryId: 'category-1',
      relatedSearch: 'basement renovation',
      sort: BusinessSort.NEARBY,
      lat: 52.13,
      lng: -106.67,
      withinKm: 5,
      limit: 5,
    });

    const sql = relatedSql(queryRaw);
    expect(sql.text).toContain('sub.distance ASC');
    expect(sql.values).toContain(5000);
    expect(sql.values).not.toContain('category-1');
  });

  it('returns related results and counts them when there are no exact ones', async () => {
    const { service } = makeService({ listResults: [[], [row(ID_2)]] });

    const { data, related, meta } = await service.getBusinesses({
      search: 'basement renovation',
      relatedSearch: 'basement renovation',
      limit: 5,
    });

    expect(data).toEqual([]);
    expect(related?.map((card) => card.id)).toEqual([ID_2]);
    expect(meta.totalCount).toBe(1);
  });

  it('answers with an empty block and runs no related SQL when the dictionary does not cover it', async () => {
    const { service, queryRaw } = makeService({ terms: [], listResults: [[row(ID_1)]] });

    const { related, meta } = await service.getBusinesses({
      search: 'piano tuning',
      relatedSearch: 'piano tuning',
      limit: 5,
    });

    expect(related).toEqual([]);
    expect(meta.totalCount).toBe(1);
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it('leaves the block out when relatedSearch is not sent', async () => {
    const { service, queryRaw, getRelatedTerms } = makeService({ listResults: [[row(ID_1)]] });

    const response = await service.getBusinesses({ search: 'basement renovation', limit: 5 });

    expect(response).not.toHaveProperty('related');
    expect(response.meta.totalCount).toBe(1);
    expect(getRelatedTerms).not.toHaveBeenCalled();
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it('keeps the results when the related query fails', async () => {
    const { service } = makeService({ listResults: [[row(ID_1)], new Error('db down')] });

    const { data, related, meta } = await service.getBusinesses({
      search: 'basement renovation',
      relatedSearch: 'basement renovation',
      limit: 5,
    });

    expect(data).toHaveLength(1);
    expect(related).toEqual([]);
    expect(meta.totalCount).toBe(1);
  });
});

describe('GetBusinessesQueryDto.relatedSearch', () => {
  it('accepts up to 1000 characters', async () => {
    const parse = (relatedSearch: string) =>
      validate(plainToInstance(GetBusinessesQueryDto, { relatedSearch }));

    expect(await parse('a'.repeat(1000))).toEqual([]);
    expect(await parse('a'.repeat(1001))).not.toEqual([]);
  });
});
