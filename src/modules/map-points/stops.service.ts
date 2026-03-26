import { Injectable, NotFoundException } from '@nestjs/common';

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
    const weekday = this.getWeekday(now);
    const take = Math.min(limit ?? DEFAULT_LIMIT, 20);

    // Load calendar records for today
    const calendars = await this.prisma.transitCalendar.findMany({
      where: {
        startDate: { lte: todayInt },
        endDate: { gte: todayInt },
        [weekday]: true,
      },
      select: { serviceId: true },
    });

    const activeServiceIds = calendars.map((c) => c.serviceId);

    const stopTimes = await this.prisma.transitStopTime.findMany({
      where: {
        stopId,
        routeId: { not: null },
        arrivalTime: { gte: nowStr },
        OR: [{ serviceId: { in: activeServiceIds } }, { serviceId: null }],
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

  private getWeekday(now: Date): string {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: TIMEZONE,
      weekday: 'long',
    })
      .format(now)
      .toLowerCase();
  }
}
