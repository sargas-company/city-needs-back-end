import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { BillingSubscriptionStatus, BusinessStatus, LaunchProgramStatus } from '@prisma/client';

import { AdminService } from '../../src/modules/admin/admin.service';
import { LaunchProgramService } from '../../src/modules/launch-program/launch-program.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { paramsOf, sqlOf } from '../utils/raw-sql';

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

  it("should not count a need towards its own author's business", async () => {
    await service.getBusinessActivity({});

    const sql = sqlOf(queryRaw).replace(/\s+/g, ' ');
    // One guard over the whole needsReceived count, ahead of all three ways a need can count.
    expect(sql).toContain(
      'FROM needs n WHERE n."userId" <> p."ownerUserId" AND ( EXISTS ( SELECT 1 FROM need_business_exposures e',
    );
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
    // service area while it existed; needs that had already expired do not.
    expect(sql).toContain('FROM needs n');
    expect(sql).toContain('n."expiresAt" > p."createdAt"');
    expect(sql).toContain('acos');
    expect(sql).not.toContain('FROM notifications');
    // Each business is measured against its own service area -- there is no global radius
    // parameter to bind any more. The page CTE row is the fallback branch; the snapshot is
    // the one that normally applies (see the history test below).
    expect(sql).toContain('p."serviceAreaType" = \'REMOTE\'');
    expect(sql).toContain('<= p."serviceRadiusKm"');
  });

  it('should count a need whose lifetime overlaps a service area that covered it', async () => {
    await service.getBusinessActivity({});

    const sql = sqlOf(queryRaw);
    expect(sql).toContain('FROM business_service_area_history h');
    expect(sql).toContain('h."businessId" = p.id');
    // Each snapshot runs until the next one starts.
    expect(sql).toContain('LEAD(h."validFrom")');
    // One moment shared by three half-open intervals: the snapshot, an ACTIVE period and the
    // need's lifetime. This is what makes a later radius or status change unable to rewrite the
    // count -- an expired need's window can no longer be overlapped by anything new.
    // The need's window ends at whichever came first: closed, taken into progress, or expired.
    expect(sql.replace(/\s+/g, ' ')).toContain(
      'GREATEST(area."validFrom", active."validFrom", n."createdAt") < ' +
        'LEAST(n."inProgressAt", n."closedAt", n."expiresAt", area."validTo", active."validTo")',
    );
    // The predicate runs on the snapshot's own columns, not on the business's current ones.
    expect(sql).toContain('area."serviceAreaType" = \'REMOTE\'');
    expect(sql).toContain('<= area."serviceRadiusKm"');
  });

  it('should count a need only for the time the business was ACTIVE', async () => {
    await service.getBusinessActivity({});

    const sql = sqlOf(queryRaw).replace(/\s+/g, ' ');
    // A business pending approval or suspended was not dispatched to, so the needs of its
    // category in that time are not its own.
    expect(sql).toContain('FROM business_status_history h WHERE h."businessId" = p.id');
    expect(sql).toContain('LEAD(h."validFrom") OVER (ORDER BY h."validFrom", h.seq)');
    expect(sql).toContain("WHERE s.status = 'ACTIVE'");
    // The fallback branch, a business with no area history, is held to its ACTIVE periods too.
    expect(sql).toContain(
      'GREATEST(active."validFrom", n."createdAt") < ' +
        'LEAST(n."inProgressAt", n."closedAt", n."expiresAt", active."validTo")',
    );
  });

  it('should keep the old behaviour for a business with no status history', async () => {
    await service.getBusinessActivity({});

    // Chosen by the history being empty, never by one period happening not to cover the need.
    const sql = sqlOf(queryRaw).replace(/\s+/g, ' ');
    expect(sql).toContain(
      "SELECT '-infinity'::timestamp, NULL::timestamp WHERE NOT EXISTS ( " +
        'SELECT 1 FROM business_status_history h WHERE h."businessId" = p.id )',
    );
  });

  it('should count the primary category only from the moment it became primary', async () => {
    await service.getBusinessActivity({});

    const sql = sqlOf(queryRaw).replace(/\s+/g, ' ');
    expect(sql).toContain('b."primaryCategorySince" FROM businesses b');
    // Needs of an earlier primary are in need_business_exposures; without the bound the
    // business would also collect the past needs of its new category. NULL -- the category it
    // registered with -- leaves the registration bound alone.
    expect(sql).toContain(
      'p."primaryCategorySince" IS NULL OR LEAST(n."inProgressAt", n."closedAt", n."expiresAt") > p."primaryCategorySince"',
    );
  });

  it('should fall back to the current service area for a business with no history', async () => {
    await service.getBusinessActivity({});

    // A business inserted straight into the database has no snapshot. It must keep the old
    // behaviour rather than count zero -- and the fallback is chosen by the history being
    // empty, never by one snapshot happening not to cover the need.
    const sql = sqlOf(queryRaw);
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain(
      'SELECT 1 FROM business_service_area_history h WHERE h."businessId" = p.id',
    );
  });

  it('should order by the same keys the cursor encodes', async () => {
    await service.getBusinessActivity({});

    expect(sqlOf(queryRaw)).toContain('ORDER BY p."createdAt" DESC, p.id DESC');
  });
});
