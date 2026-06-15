/**
 * Resolves which GTFS service IDs are "effective" for a given day.
 *
 * A transit feed often publishes a schedule for a future service window (e.g.
 * the summer schedule effective Jun 28 – Aug 29 is published weeks early). In
 * that gap no calendar covers "today", so a strict active-today filter returns
 * nothing — buses appear to stop running. To stay useful we fall back to the
 * nearest published period and show what runs on today's weekday there.
 *
 * NOTE: multi-city — callers must pre-filter `calendars` to a single city once
 * the transit tables gain a `city` column. Service IDs are only unique per city.
 */

const DAY_FIELDS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

export interface CalendarRow {
  serviceId: string;
  startDate: number; // YYYYMMDD
  endDate: number; // YYYYMMDD
  monday: boolean;
  tuesday: boolean;
  wednesday: boolean;
  thursday: boolean;
  friday: boolean;
  saturday: boolean;
  sunday: boolean;
}

export type EffectiveMode = 'today' | 'nearest' | 'none';

export interface EffectiveServices {
  serviceIds: string[];
  mode: EffectiveMode;
}

/**
 * @param calendars   Calendar rows (already scoped to one city).
 * @param todayInt    Today as YYYYMMDD in the city's timezone.
 * @param weekdayIndex 0 = Sunday … 6 = Saturday (in the city's timezone).
 */
export function resolveEffectiveServiceIds(
  calendars: CalendarRow[],
  todayInt: number,
  weekdayIndex: number,
): EffectiveServices {
  const dayField = DAY_FIELDS[weekdayIndex];
  const runsToday = (c: CalendarRow): boolean => c[dayField] === true;
  const coversToday = (c: CalendarRow): boolean => c.startDate <= todayInt && todayInt <= c.endDate;

  // 1 — Services genuinely active today.
  const activeToday = calendars.filter((c) => coversToday(c) && runsToday(c));
  if (activeToday.length > 0) {
    return { serviceIds: activeToday.map((c) => c.serviceId), mode: 'today' };
  }

  if (calendars.length === 0) {
    return { serviceIds: [], mode: 'none' };
  }

  // 2 — Fallback: the nearest published period(s), filtered to today's weekday.
  // Distance is 0 when the period covers today, otherwise the gap (in raw
  // YYYYMMDD units) to its closest edge — good enough to rank distinct periods.
  const distance = (c: CalendarRow): number =>
    coversToday(c) ? 0 : Math.min(Math.abs(c.startDate - todayInt), Math.abs(c.endDate - todayInt));

  let minDistance = Infinity;
  for (const c of calendars) {
    minDistance = Math.min(minDistance, distance(c));
  }

  const nearest = calendars.filter((c) => distance(c) === minDistance && runsToday(c));

  return {
    serviceIds: nearest.map((c) => c.serviceId),
    mode: nearest.length > 0 ? 'nearest' : 'none',
  };
}
