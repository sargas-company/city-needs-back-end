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
  categoryId: 'category-1',
  serviceAreaType: ServiceAreaType.RADIUS,
  serviceRadiusKm: 20,
  lat: 51.5074,
  lng: -0.1278,
};

const makeRow = (overrides: Record<string, unknown> = {}) => ({
  id: NEED_ID,
  status: NeedStatus.OPEN,
  expiresAt: LATER,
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

const resolveOne = async (overrides: Record<string, unknown> = {}) => {
  const map = await resolveNeedAvailability(
    makePrisma([makeRow(overrides)]).prisma,
    business,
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

  it("matches a service by the business's category or by a match row, like the feed", async () => {
    const { prisma, queryRaw } = makePrisma([makeRow()]);

    await resolveNeedAvailability(prisma, business, [NEED_ID], NOW);

    const [fragments, ...values] = queryRaw.mock.calls[0] as [string[], ...unknown[]];
    const text = fragments.join('?').replace(/\s+/g, ' ');
    expect(text).toContain('n."categoryId" = ? OR EXISTS');
    expect(text).toContain('FROM need_business_matches m');
    expect(values).toEqual(expect.arrayContaining(['category-1', 'business-1']));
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
        categoryId: 'category-1',
        serviceAreaType: ServiceAreaType.RADIUS,
        serviceRadiusKm: 50,
        location: { lat: 1, lng: 2 },
      }),
    ).toEqual({
      id: 'business-1',
      categoryId: 'category-1',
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
        categoryId: null,
        serviceAreaType: ServiceAreaType.REMOTE,
        serviceRadiusKm: 20,
        location: null,
      }),
    ).toMatchObject({ lat: null, lng: null });
  });
});
