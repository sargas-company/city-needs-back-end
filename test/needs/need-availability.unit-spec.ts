import { NeedStatus, Prisma, ServiceAreaType } from '@prisma/client';

import {
  NEED_OUT_OF_REACH_MESSAGE,
  NEED_UNAVAILABLE_MESSAGES,
  NeedUnavailableReason,
  resolveNeedAvailability,
  toBusinessServiceArea,
} from '../../src/modules/needs/need-availability';
import { PrismaService } from '../../src/prisma/prisma.service';

const NEED_ID = 'need-1';
const NOW = new Date('2026-09-11T12:00:00.000Z');
const LATER = new Date('2026-09-12T12:00:00.000Z');
const EARLIER = new Date('2026-09-11T11:00:00.000Z');

const business = {
  id: 'business-1',
  categoriesChangedAt: null as Date | null,
  serviceAreaType: ServiceAreaType.RADIUS,
  serviceRadiusKm: 20,
  lat: 51.5074,
  lng: -0.1278,
};

/** Inlines nested `Prisma.Sql` fragments so assertions read the whole statement. */
const flattenSql = (
  fragments: readonly string[],
  values: unknown[],
): { text: string; values: unknown[] } => {
  const flat: unknown[] = [];
  const text = fragments.reduce((acc, part, i) => {
    if (i === 0) return part;
    const value = values[i - 1];
    if (typeof value === 'object' && value !== null && 'strings' in value && 'values' in value) {
      const nested = value as { strings: string[]; values: unknown[] };
      flat.push(...nested.values);
      return acc + nested.strings.join('?') + part;
    }
    flat.push(value);
    return acc + '?' + part;
  }, '');
  return { text: text.replace(/\s+/g, ' '), values: flat };
};

const makeRow = (overrides: Record<string, unknown> = {}) => ({
  id: NEED_ID,
  status: NeedStatus.OPEN,
  expiresAt: LATER,
  createdAt: EARLIER,
  withinServiceArea: true,
  offersService: true,
  hasOffer: false,
  wasNotified: false,
  wasViewed: false,
  ...overrides,
});

const makePrisma = (rows: unknown[]) => {
  const queryRaw = jest.fn().mockResolvedValue(rows);

  return { prisma: { $queryRaw: queryRaw } as unknown as PrismaService, queryRaw };
};

const resolveOne = async (
  overrides: Record<string, unknown> = {},
  looking: typeof business = business,
) => {
  const map = await resolveNeedAvailability(
    makePrisma([makeRow(overrides)]).prisma,
    looking,
    [NEED_ID],
    NOW,
  );

  const resolved = map.get(NEED_ID);
  if (!resolved) {
    throw new Error('expected a verdict for the need');
  }

  return resolved;
};

describe('resolveNeedAvailability', () => {
  it('returns an available verdict with no reason or message', async () => {
    const { availability } = await resolveOne();

    expect(availability).toEqual({ isAvailable: true, reason: null, message: null });
  });

  it('marks a need outside the service area unavailable', async () => {
    const { availability } = await resolveOne({ withinServiceArea: false });

    expect(availability.isAvailable).toBe(false);
    expect(availability.reason).toBe(NeedUnavailableReason.OUT_OF_SERVICE_AREA);
  });

  // ── Service match ─────────────────────────────────────────────────────────

  it('marks a need the business no longer offers a service for unavailable', async () => {
    const { availability } = await resolveOne({ offersService: false });

    expect(availability).toEqual({
      isAvailable: false,
      reason: NeedUnavailableReason.SERVICE_MISMATCH,
      message: NEED_UNAVAILABLE_MESSAGES[NeedUnavailableReason.SERVICE_MISMATCH],
    });
    expect(availability.message).toMatch(/services/i);
  });

  describe('after a category change', () => {
    // The need (createdAt: EARLIER) was posted before the business changed its categories.
    const moved = { ...business, categoriesChangedAt: NOW };

    it('names the category, not a service, as what took the need away', async () => {
      const { availability } = await resolveOne({ offersService: false }, moved);

      expect(availability).toEqual({
        isAvailable: false,
        reason: NeedUnavailableReason.CATEGORY_MISMATCH,
        message: NEED_UNAVAILABLE_MESSAGES[NeedUnavailableReason.CATEGORY_MISMATCH],
      });
      expect(availability.message).toMatch(/category/i);
    });

    it('keeps SERVICE_MISMATCH for a need posted after the change', async () => {
      const { availability } = await resolveOne({ offersService: false, createdAt: LATER }, moved);

      expect(availability.reason).toBe(NeedUnavailableReason.SERVICE_MISMATCH);
    });

    it('leaves a need that still matches available', async () => {
      const { availability } = await resolveOne({}, moved);

      expect(availability.isAvailable).toBe(true);
    });

    it('keeps a need available when the business already offered on it', async () => {
      const { availability } = await resolveOne({ offersService: false, hasOffer: true }, moved);

      expect(availability.isAvailable).toBe(true);
    });

    it('still reports the service area first when the need fell out of both', async () => {
      const { availability } = await resolveOne(
        { offersService: false, withinServiceArea: false },
        moved,
      );

      expect(availability.reason).toBe(NeedUnavailableReason.OUT_OF_SERVICE_AREA);
    });
  });

  it('keeps a need available without a service match when the business already offered on it', async () => {
    const { availability } = await resolveOne({ offersService: false, hasOffer: true });

    expect(availability.isAvailable).toBe(true);
  });

  it('reports the service area before the service match when both apply', async () => {
    const { availability } = await resolveOne({ withinServiceArea: false, offersService: false });

    expect(availability.reason).toBe(NeedUnavailableReason.OUT_OF_SERVICE_AREA);
  });

  it('reports expiry and closure before the service match', async () => {
    expect(
      (await resolveOne({ offersService: false, expiresAt: EARLIER })).availability.reason,
    ).toBe(NeedUnavailableReason.EXPIRED);
    expect(
      (await resolveOne({ offersService: false, status: NeedStatus.COMPLETED })).availability
        .reason,
    ).toBe(NeedUnavailableReason.CLOSED);
  });

  it("matches a service by the business's categories or by a match row, like the feed", async () => {
    const { prisma, queryRaw } = makePrisma([makeRow()]);

    await resolveNeedAvailability(prisma, business, [NEED_ID], NOW);

    const [fragments, ...values] = queryRaw.mock.calls[0] as [string[], ...unknown[]];
    const { text, values: flat } = flattenSql(fragments, values);
    // Any of its categories, and a section-level need reaches its subcategories.
    expect(text).toContain('FROM business_categories bc');
    expect(text).toContain('c.id = n."categoryId" OR c."parentId" = n."categoryId"');
    expect(text).toMatch(/\) OR EXISTS \( SELECT 1 FROM need_business_matches m/);
    expect(flat).toEqual(expect.arrayContaining(['business-1']));
  });

  // ── Expiry beats everything ───────────────────────────────────────────────

  it('reports expiry from the timestamp, before the cron has moved the status', async () => {
    const { availability } = await resolveOne({ status: NeedStatus.OPEN, expiresAt: EARLIER });

    expect(availability.reason).toBe(NeedUnavailableReason.EXPIRED);
  });

  it('reports expiry once the status has caught up', async () => {
    const { availability } = await resolveOne({ status: NeedStatus.EXPIRED });

    expect(availability.reason).toBe(NeedUnavailableReason.EXPIRED);
  });

  it('prefers expiry over service area when both apply', async () => {
    const { availability } = await resolveOne({ expiresAt: EARLIER, withinServiceArea: false });

    expect(availability.reason).toBe(NeedUnavailableReason.EXPIRED);
  });

  // ── Closed ────────────────────────────────────────────────────────────────

  it.each([NeedStatus.IN_PROGRESS, NeedStatus.COMPLETED, NeedStatus.CANCELLED])(
    'reports %s as closed rather than expired',
    async (status) => {
      const { availability } = await resolveOne({ status });

      expect(availability.reason).toBe(NeedUnavailableReason.CLOSED);
    },
  );

  // ── An existing offer outranks the service area, never the clock ──────────

  it('keeps a need available outside the area when the business already offered on it', async () => {
    const { availability } = await resolveOne({ withinServiceArea: false, hasOffer: true });

    expect(availability.isAvailable).toBe(true);
  });

  it('still expires a need the business has offered on', async () => {
    const { availability } = await resolveOne({ expiresAt: EARLIER, hasOffer: true });

    expect(availability.reason).toBe(NeedUnavailableReason.EXPIRED);
  });

  // ── Claim ─────────────────────────────────────────────────────────────────

  it.each([['hasOffer'], ['wasNotified'], ['wasViewed']])(
    'treats %s as a claim on the need',
    async (field) => {
      const { hasClaim } = await resolveOne({ [field]: true });

      expect(hasClaim).toBe(true);
    },
  );

  it('reports no claim for a business that was never told about the need', async () => {
    const { hasClaim } = await resolveOne();

    expect(hasClaim).toBe(false);
  });

  // ── Copy ──────────────────────────────────────────────────────────────────

  it('gives expiry and service area the same message, naming both possibilities', () => {
    expect(NEED_UNAVAILABLE_MESSAGES[NeedUnavailableReason.EXPIRED]).toBe(
      NEED_OUT_OF_REACH_MESSAGE,
    );
    expect(NEED_UNAVAILABLE_MESSAGES[NeedUnavailableReason.OUT_OF_SERVICE_AREA]).toBe(
      NEED_OUT_OF_REACH_MESSAGE,
    );
    expect(NEED_OUT_OF_REACH_MESSAGE).toMatch(/expired/i);
    expect(NEED_OUT_OF_REACH_MESSAGE).toMatch(/service area/i);
  });

  // ── No point to measure from ──────────────────────────────────────────────

  /** The service-area predicate is the first value interpolated into the raw query. */
  const areaPredicateOf = (queryRaw: jest.Mock): string => {
    const [, areaExpr] = queryRaw.mock.calls[0] as [TemplateStringsArray, Prisma.Sql];

    return areaExpr.sql;
  };

  it.each([
    ['a REMOTE business', { ...business, serviceAreaType: ServiceAreaType.REMOTE }],
    ['a business with no location', { ...business, lat: null, lng: null }],
  ])('skips the service-area test for %s', async (_label, area) => {
    const { prisma, queryRaw } = makePrisma([makeRow()]);

    await resolveNeedAvailability(prisma, area, [NEED_ID], NOW);

    expect(areaPredicateOf(queryRaw)).toBe('TRUE');
  });

  it('applies the shared distance predicate for a located radius business', async () => {
    const { prisma, queryRaw } = makePrisma([makeRow()]);

    await resolveNeedAvailability(prisma, business, [NEED_ID], NOW);

    expect(areaPredicateOf(queryRaw)).toContain('acos');
  });

  // ── Query shape ───────────────────────────────────────────────────────────

  it('does not query at all for an empty id list', async () => {
    const { prisma, queryRaw } = makePrisma([]);

    await expect(resolveNeedAvailability(prisma, business, [])).resolves.toEqual(new Map());
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('omits needs the query did not return, so a deleted need has no verdict', async () => {
    const map = await resolveNeedAvailability(makePrisma([]).prisma, business, [NEED_ID], NOW);

    expect(map.has(NEED_ID)).toBe(false);
  });
});

describe('toBusinessServiceArea', () => {
  it('flattens a located business', () => {
    expect(
      toBusinessServiceArea({
        id: 'business-1',
        categoriesChangedAt: NOW,
        serviceAreaType: ServiceAreaType.RADIUS,
        serviceRadiusKm: 50,
        location: { lat: 1, lng: 2 },
      }),
    ).toEqual({
      id: 'business-1',
      categoriesChangedAt: NOW,
      serviceAreaType: ServiceAreaType.RADIUS,
      serviceRadiusKm: 50,
      lat: 1,
      lng: 2,
    });
  });

  it('carries a missing location through as nulls', () => {
    expect(
      toBusinessServiceArea({
        id: 'business-1',
        categoriesChangedAt: null,
        serviceAreaType: ServiceAreaType.REMOTE,
        serviceRadiusKm: 20,
        location: null,
      }),
    ).toMatchObject({ lat: null, lng: null });
  });
});
