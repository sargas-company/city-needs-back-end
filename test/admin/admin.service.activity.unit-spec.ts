import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { BillingSubscriptionStatus, BusinessStatus, LaunchProgramStatus } from '@prisma/client';

import { DEFAULT_NEARBY_NEED_RADIUS_KM } from '../../src/common/config/nearby-needs.config';
import { AdminService } from '../../src/modules/admin/admin.service';
import { LaunchProgramService } from '../../src/modules/launch-program/launch-program.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const CREATED_AT = new Date('2026-08-17T06:48:15.543Z');
const LAST_ACTIVE_AT = new Date('2026-07-01T10:00:00.000Z');

/**
 * One row exactly as Postgres hands it back: counters are `bigint`, timestamps
 * are `Date`. The mapping under test has to narrow both.
 */
const makeRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'biz-1',
  name: 'Suchi makeover studio',
  city: 'Saskatoon',
  categoryId: 'cat-1',
  categoryTitle: 'Makeup Artist',
  createdAt: CREATED_AT,
  lastActiveAt: LAST_ACTIVE_AT,
  launchProgramStatus: LaunchProgramStatus.ACTIVE,
  profileCompletion: 78,
  needsReceived: 4n,
  needsOpened: 2n,
  offersSubmitted: 1n,
  contactsInitiated: 0n,
  bookings: 3n,
  reels: 2n,
  billingStatus: BillingSubscriptionStatus.ACTIVE,
  ...overrides,
});

/**
 * Shared SQL fragments reach `$queryRaw` as interpolated `Prisma.Sql` values,
 * not as template text, so both helpers below have to walk into them.
 */
interface SqlFragment {
  strings: readonly string[];
  values: unknown[];
}

const isSqlFragment = (value: unknown): value is SqlFragment =>
  typeof value === 'object' &&
  value !== null &&
  Array.isArray((value as { strings?: unknown }).strings);

const render = (strings: readonly string[], values: unknown[]): string =>
  strings.reduce((acc, part, i) => {
    if (i === 0) return part;
    const value = values[i - 1];
    return acc + (isSqlFragment(value) ? render(value.strings, value.values) : ' ') + part;
  }, '');

/** Flattens the tagged-template call into a single string of SQL. */
const sqlOf = (mock: jest.Mock, call = 0): string => {
  const [strings, ...values] = mock.mock.calls[call] as [TemplateStringsArray, ...unknown[]];
  return render(strings, values);
};

/** The values interpolated into the tagged template, in order. */
const paramsOf = (mock: jest.Mock, call = 0): unknown[] => {
  const flatten = (values: unknown[]): unknown[] =>
    values.flatMap((value) => (isSqlFragment(value) ? flatten(value.values) : [value]));

  return flatten((mock.mock.calls[call] as unknown[]).slice(1));
};

describe('AdminService.getBusinessActivity', () => {
  let service: AdminService;
  let queryRaw: jest.Mock;

  beforeEach(async () => {
    queryRaw = jest.fn().mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: { $queryRaw: queryRaw } },
        { provide: LaunchProgramService, useValue: {} },
        { provide: NotificationsService, useValue: { sendNeedMatchNotification: jest.fn() } },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
  });

  // ── mapping ───────────────────────────────────────────────────────────────

  it('should map a raw row to the DTO, narrowing bigint counters to numbers', async () => {
    queryRaw.mockResolvedValue([makeRow()]);

    const result = await service.getBusinessActivity({});

    expect(result.items).toEqual([
      {
        id: 'biz-1',
        name: 'Suchi makeover studio',
        city: 'Saskatoon',
        category: { id: 'cat-1', title: 'Makeup Artist' },
        lastActiveAt: LAST_ACTIVE_AT.toISOString(),
        profileCompletion: 78,
        needsReceived: 4,
        needsOpened: 2,
        offersSubmitted: 1,
        contactsInitiated: 0,
        bookings: 3,
        reels: 2,
        subscription: {
          billing: BillingSubscriptionStatus.ACTIVE,
          launchProgram: LaunchProgramStatus.ACTIVE,
        },
      },
    ]);
    result.items[0].needsReceived satisfies number;
    expect(typeof result.items[0].needsReceived).toBe('number');
  });

  it('should keep a never-active owner and a business without a Stripe subscription', async () => {
    queryRaw.mockResolvedValue([makeRow({ lastActiveAt: null, billingStatus: null, city: null })]);

    const result = await service.getBusinessActivity({});

    expect(result.items[0].lastActiveAt).toBeNull();
    expect(result.items[0].city).toBeNull();
    expect(result.items[0].subscription).toEqual({
      billing: null,
      launchProgram: LaunchProgramStatus.ACTIVE,
    });
  });

  // ── pagination ────────────────────────────────────────────────────────────

  it('should request one row more than the limit to detect the next page', async () => {
    await service.getBusinessActivity({ limit: 5 });

    expect(paramsOf(queryRaw)).toContain(6);
  });

  it('should default the limit to 20', async () => {
    await service.getBusinessActivity({});

    expect(paramsOf(queryRaw)).toContain(21);
  });

  it('should trim the extra row and encode a cursor from the last kept row', async () => {
    queryRaw.mockResolvedValue([
      makeRow({ id: 'biz-1' }),
      makeRow({ id: 'biz-2', createdAt: CREATED_AT }),
      makeRow({ id: 'biz-3' }),
    ]);

    const result = await service.getBusinessActivity({ limit: 2 });

    expect(result.items.map((i) => i.id)).toEqual(['biz-1', 'biz-2']);
    expect(result.meta.hasNextPage).toBe(true);
    expect(JSON.parse(Buffer.from(result.meta.nextCursor!, 'base64').toString())).toEqual({
      createdAt: CREATED_AT.toISOString(),
      id: 'biz-2',
    });
  });

  it('should not emit a cursor on the last page', async () => {
    queryRaw.mockResolvedValue([makeRow()]);

    const result = await service.getBusinessActivity({ limit: 2 });

    expect(result.meta).toEqual({ nextCursor: null, hasNextPage: false });
  });

  it('should feed a decoded cursor into the query', async () => {
    const cursor = Buffer.from(
      JSON.stringify({ createdAt: CREATED_AT.toISOString(), id: 'biz-9' }),
    ).toString('base64');

    await service.getBusinessActivity({ cursor });

    const params = paramsOf(queryRaw);
    expect(params).toContain(CREATED_AT.toISOString());
    expect(params).toContain('biz-9');
  });

  it('should reject a malformed cursor before touching the database', async () => {
    await expect(service.getBusinessActivity({ cursor: 'not-base64-json' })).rejects.toThrow(
      BadRequestException,
    );
    expect(queryRaw).not.toHaveBeenCalled();
  });

  // ── filters ───────────────────────────────────────────────────────────────

  it('should pass every filter as NULL when none is supplied', async () => {
    await service.getBusinessActivity({});

    // search, city, categoryId, status, inactiveDays and both cursor halves,
    // each interpolated twice except the cursor id.
    expect(paramsOf(queryRaw).filter((p) => p === null)).toHaveLength(13);
  });

  it('should wrap the search term in wildcards for ILIKE', async () => {
    await service.getBusinessActivity({ search: 'Spa' });

    expect(paramsOf(queryRaw)).toContain('%Spa%');
    expect(sqlOf(queryRaw)).toContain('ILIKE');
  });

  it('should pass city, category, status and inactiveDays through', async () => {
    await service.getBusinessActivity({
      city: 'Saskatoon',
      categoryId: 'cat-1',
      status: BusinessStatus.ACTIVE,
      inactiveDays: 30,
    });

    const params = paramsOf(queryRaw);
    expect(params).toContain('Saskatoon');
    expect(params).toContain('cat-1');
    expect(params).toContain(BusinessStatus.ACTIVE);
    expect(params).toContain(30);
  });

  it('should turn inactiveDays=never into a lastActiveAt IS NULL filter', async () => {
    await service.getBusinessActivity({ inactiveDays: 'never' });

    const params = paramsOf(queryRaw);
    // The day-count predicate is disabled, the never-active one is switched on.
    expect(params).toContain(true);
    expect(params).not.toContain('never');
    expect(sqlOf(queryRaw)).toContain('::boolean IS NOT TRUE OR u."lastActiveAt" IS NULL');
  });

  it('should leave the never-active filter off for a plain inactiveDays', async () => {
    await service.getBusinessActivity({ inactiveDays: 30 });

    expect(paramsOf(queryRaw)).toContain(false);
  });

  // ── query shape ───────────────────────────────────────────────────────────

  it('should exclude never-active owners from the inactiveDays filter', async () => {
    await service.getBusinessActivity({ inactiveDays: 30 });

    // The day-count predicate compares lastActiveAt directly, so NULL owners
    // fall out of it; they stay reachable only through inactiveDays=never.
    expect(sqlOf(queryRaw)).not.toContain('::int IS NULL\n            OR u."lastActiveAt" IS NULL');
    expect(sqlOf(queryRaw)).toContain('make_interval');
  });

  it('should aggregate over the selected page only', async () => {
    await service.getBusinessActivity({});

    const sql = sqlOf(queryRaw);
    expect(sql).toContain('WITH page AS');
    expect(sql).toContain('FROM page p');
    // Every counter is correlated to the page row, never a full-table scan.
    expect(sql).toContain('nv."businessId" = p.id');
    expect(sql).toContain('n."categoryId" = p."categoryId"');
  });

  it('should count needs received by geography, not by delivered notifications', async () => {
    await service.getBusinessActivity({});

    const sql = sqlOf(queryRaw);
    // Needs it never got a push for still count, so long as they landed in its
    // radius while it existed; needs that had already expired do not.
    expect(sql).toContain('FROM needs n');
    expect(sql).toContain('n."expiresAt" > p."createdAt"');
    expect(sql).toContain('acos');
    expect(sql).not.toContain('FROM notifications');
    expect(paramsOf(queryRaw)).toContain(DEFAULT_NEARBY_NEED_RADIUS_KM);
  });

  it('should order by the same keys the cursor encodes', async () => {
    await service.getBusinessActivity({});

    expect(sqlOf(queryRaw)).toContain('ORDER BY p."createdAt" DESC, p.id DESC');
  });
});
