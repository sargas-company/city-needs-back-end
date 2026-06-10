import {
  CalendarRow,
  resolveEffectiveServiceIds,
} from 'src/modules/map-points/transit-service.util';

// Helper to build a calendar row with sensible defaults.
function cal(partial: Partial<CalendarRow> & Pick<CalendarRow, 'serviceId'>): CalendarRow {
  return {
    startDate: 20260628,
    endDate: 20260829,
    monday: false,
    tuesday: false,
    wednesday: false,
    thursday: false,
    friday: false,
    saturday: false,
    sunday: false,
    ...partial,
  };
}

describe('resolveEffectiveServiceIds', () => {
  it('returns no services when calendar is empty', () => {
    expect(resolveEffectiveServiceIds([], 20260610, 3)).toEqual({ serviceIds: [], mode: 'none' });
  });

  it('returns services active today (date in range + weekday matches)', () => {
    const calendars = [
      cal({ serviceId: '1', wednesday: true }), // weekday service
      cal({ serviceId: '2', saturday: true }), // weekend service
    ];
    // 2026-07-01 is a Wednesday, inside Jun 28 – Aug 29.
    const result = resolveEffectiveServiceIds(calendars, 20260701, 3);
    expect(result.mode).toBe('today');
    expect(result.serviceIds).toEqual(['1']);
  });

  it('falls back to the nearest upcoming period when today is before the schedule', () => {
    const calendars = [
      cal({ serviceId: '1', wednesday: true }),
      cal({ serviceId: '2', saturday: true }),
    ];
    // 2026-06-10 is a Wednesday but before the Jun 28 start → gap.
    const result = resolveEffectiveServiceIds(calendars, 20260610, 3);
    expect(result.mode).toBe('nearest');
    expect(result.serviceIds).toEqual(['1']);
  });

  it('returns none in the gap when no service runs on that weekday', () => {
    const calendars = [cal({ serviceId: '1', wednesday: true })];
    // 2026-06-13 is a Saturday; the only service runs Wednesdays → nothing to show.
    const result = resolveEffectiveServiceIds(calendars, 20260613, 6);
    expect(result).toEqual({ serviceIds: [], mode: 'none' });
  });

  it('picks the nearest period when multiple windows exist', () => {
    const calendars = [
      cal({ serviceId: 'spring', startDate: 20260301, endDate: 20260415, wednesday: true }),
      cal({ serviceId: 'summer', startDate: 20260628, endDate: 20260829, wednesday: true }),
    ];
    // 2026-06-10: closer to the summer window's start than to the spring window's end.
    const result = resolveEffectiveServiceIds(calendars, 20260610, 3);
    expect(result.mode).toBe('nearest');
    expect(result.serviceIds).toEqual(['summer']);
  });
});
