import { Test, TestingModule } from '@nestjs/testing';

import { AdminService } from '../../src/modules/admin/admin.service';
import { AdminStatisticsDatePreset } from '../../src/modules/admin/dto/get-admin-statistics-query.dto';
import { LaunchProgramService } from '../../src/modules/launch-program/launch-program.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

describe('AdminService.getStatisticsSummary', () => {
  let service: AdminService;
  let queryRaw: jest.Mock;
  let findUniqueCategory: jest.Mock;

  beforeEach(async () => {
    queryRaw = jest.fn();
    findUniqueCategory = jest.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        {
          provide: PrismaService,
          useValue: {
            $queryRaw: queryRaw,
            category: { findUnique: findUniqueCategory },
          },
        },
        { provide: LaunchProgramService, useValue: {} },
        { provide: NotificationsService, useValue: {} },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
  });

  it('should calculate metrics, conversion rate, and match rate correctly', async () => {
    // Mock 1: core metrics
    const mockMetrics = [
      {
        total_users: 50n,
        new_users: 10n,
        total_businesses: 30n,
        new_businesses: 5n,
        needs_posted: 20n,
        matched_needs: 15n,
        zero_match_needs: 5n,
        completed_needs: 4n,
        cancelled_needs: 2n,
        total_reels: 12n,
      },
    ];

    // Mock 2: timeline
    const mockTimeline = [
      {
        day: '2026-08-01',
        needs_posted: 5n,
        matched_needs: 3n,
        completed_needs: 1n,
        cancelled_needs: 0n,
        new_users: 2n,
        new_businesses: 1n,
      },
    ];

    // Mock 3: category breakdown
    const mockCatBreakdown = [
      {
        categoryId: 'cat-1',
        title: 'Realtors',
        needs_count: 10n,
        businesses_count: 8n,
        completed_count: 2n,
      },
    ];

    // Mock 4: status breakdown
    const mockStatusBreakdown = [
      { status: 'COMPLETED', count: 4n },
      { status: 'CANCELLED', count: 2n },
      { status: 'MATCHED', count: 14n },
    ];

    queryRaw
      .mockResolvedValueOnce(mockMetrics)
      .mockResolvedValueOnce(mockTimeline)
      .mockResolvedValueOnce(mockCatBreakdown)
      .mockResolvedValueOnce(mockStatusBreakdown);

    const result = await service.getStatisticsSummary({
      datePreset: AdminStatisticsDatePreset.LAST_7_DAYS,
    });

    expect(result.totalUsers).toBe(50);
    expect(result.newUsers).toBe(10);
    expect(result.totalBusinesses).toBe(30);
    expect(result.newBusinesses).toBe(5);
    expect(result.needsPosted).toBe(20);
    expect(result.matchedNeeds).toBe(15);
    expect(result.zeroMatchNeeds).toBe(5);
    expect(result.completedNeeds).toBe(4);
    expect(result.cancelledNeeds).toBe(2);
    // conversionRate: (4 / 20) * 100 = 20.0%
    expect(result.conversionRate).toBe(20.0);
    // matchRate: (15 / 20) * 100 = 75.0%
    expect(result.matchRate).toBe(75.0);

    // Verify written definitions exist
    expect(result.definitions).toBeDefined();
    expect(result.definitions.conversionRate).toContain('Marketplace fulfillment rate');
    expect(result.definitions.matchedNeeds).toBeDefined();
    expect(result.definitions.zeroMatchNeeds).toBeDefined();

    // Verify timeline
    expect(result.timeline).toHaveLength(1);
    expect(result.timeline[0].needsPosted).toBe(5);

    // Verify category breakdown
    expect(result.categoryBreakdown).toHaveLength(1);
    expect(result.categoryBreakdown[0].title).toBe('Realtors');

    // Verify status breakdown
    expect(result.statusBreakdown).toHaveLength(8);
    const completed = result.statusBreakdown.find((s) => s.status === 'COMPLETED');
    expect(completed?.label).toBe('Completed');
    expect(completed?.color).toBe('#10B981');
    expect(completed?.count).toBe(4);
  });

  it('should handle zero needs posted without division by zero', async () => {
    queryRaw
      .mockResolvedValueOnce([
        {
          total_users: 10n,
          new_users: 0n,
          total_businesses: 5n,
          new_businesses: 0n,
          needs_posted: 0n,
          matched_needs: 0n,
          zero_match_needs: 0n,
          completed_needs: 0n,
          cancelled_needs: 0n,
          total_reels: 0n,
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const result = await service.getStatisticsSummary({
      datePreset: AdminStatisticsDatePreset.TODAY,
    });

    expect(result.needsPosted).toBe(0);
    expect(result.conversionRate).toBe(0);
    expect(result.matchRate).toBe(0);
  });
});
