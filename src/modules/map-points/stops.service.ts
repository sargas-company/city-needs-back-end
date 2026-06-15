import { Injectable, NotFoundException } from '@nestjs/common';

import { resolveEffectiveServiceIds } from './transit-service.util';
import { PrismaService } from '../../prisma/prisma.service';

const DEFAULT_LIMIT = 10;
const TIMEZONE = 'America/Regina';

@Injectable()
export class StopsService {
  constructor(private readonly prisma: PrismaService) {}

  async getArrivals(stopId: string, limit?: number, onlyActive?: boolean) {
    const stop = await this.prisma.mapPoint.findUnique({
      where: { id: stopId },
      select: { id: true },
    });

    if (!stop) {
      throw new NotFoundException('Stop not found');
    }

    const now = new Date();
    const nowStr = this.getTimeStr(now);
    const todayInt = this.getDateInt(now);
    const weekdayIndex = this.getWeekdayIndex(now);
    const take = Math.min(limit ?? DEFAULT_LIMIT, 20);

    // Resolve effective services: those active today, or — if the feed's schedule
    // hasn't started yet (gap between published periods) — the nearest period for
    // today's weekday, so arrivals still render instead of going blank.
    // TODO(multi-city): filter calendars by city once transit tables carry it.
    const calendars = await this.prisma.transitCalendar.findMany({
      select: {
        serviceId: true,
        startDate: true,
        endDate: true,
        monday: true,
        tuesday: true,
        wednesday: true,
        thursday: true,
        friday: true,
        saturday: true,
        sunday: true,
      },
    });

    const { serviceIds: effectiveServiceIds } = resolveEffectiveServiceIds(
      calendars,
      todayInt,
      weekdayIndex,
    );

    const stopTimes = await this.prisma.transitStopTime.findMany({
      where: {
        stopId,
        routeId: { not: null },
        arrivalTime: { gte: nowStr },
        OR: [{ serviceId: { in: effectiveServiceIds } }, { serviceId: null }],
        ...(onlyActive && { route: { isActive: true } }),
      },
      select: {
        arrivalTime: true,
        route: {
          select: {
            id: true,
            shortName: true,
            color: true,
          },
        },
      },
      orderBy: { arrivalTime: 'asc' },
      take,
    });

    return stopTimes
      .filter((st) => st.route !== null)
      .map((st) => ({
        routeId: st.route!.id,
        routeShortName: st.route!.shortName,
        color: st.route!.color,
        arrivalTime: st.arrivalTime.slice(0, 5),
      }));
  }

  private getTimeStr(now: Date): string {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });

    const parts = formatter.formatToParts(now);
    const hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
    const second = parts.find((p) => p.type === 'second')?.value ?? '00';

    return `${hour}:${minute}:${second}`;
  }

  private getDateInt(now: Date): number {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

    const parts = formatter.formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value ?? '0000';
    const month = parts.find((p) => p.type === 'month')?.value ?? '00';
    const day = parts.find((p) => p.type === 'day')?.value ?? '00';

    return Number(`${year}${month}${day}`);
  }

  private getWeekdayIndex(now: Date): number {
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: TIMEZONE,
      weekday: 'short',
    }).format(now);

    const map: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };

    return map[weekday] ?? 0;
  }
}
