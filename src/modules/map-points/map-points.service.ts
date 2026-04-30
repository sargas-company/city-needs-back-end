import { BadRequestException, Injectable } from '@nestjs/common';
import { MapPointType, Prisma } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';

const MAX_RESULTS = 120;

@Injectable()
export class MapPointsService {
  constructor(private readonly prisma: PrismaService) {}

  async findByBounds(
    minLat: number,
    maxLat: number,
    minLng: number,
    maxLng: number,
    type?: MapPointType,
    onlyActive?: boolean,
  ) {
    if (minLat > maxLat || minLng > maxLng) {
      throw new BadRequestException('Invalid bounding box');
    }

    // ~20km bounding box limit to prevent heavy queries
    const MAX_DELTA = 0.025;
    if (maxLat - minLat > MAX_DELTA || maxLng - minLng > MAX_DELTA) {
      throw new BadRequestException('Bounding box too large');
    }

    const where: Prisma.MapPointWhereInput = {
      isActive: true,
      lat: { gte: minLat, lte: maxLat },
      lng: { gte: minLng, lte: maxLng },
      ...(type && { type }),
    };

    // TODO: consider pagination or clustering for large bounding boxes
    const points = await this.prisma.mapPoint.findMany({
      where,
      select: {
        id: true,
        name: true,
        lat: true,
        lng: true,
        type: true,
        transitRoutes: {
          where: onlyActive ? { route: { isActive: true } } : undefined,
          select: {
            route: {
              select: {
                id: true,
                shortName: true,
                color: true,
                isActive: true,
              },
            },
          },
          orderBy: [{ route: { isActive: 'desc' } }, { route: { shortName: 'asc' } }],
        },
      },
      orderBy: [{ lat: 'asc' }, { lng: 'asc' }],
      take: MAX_RESULTS,
    });

    return points.map((point) => ({
      id: point.id,
      name: point.name,
      lat: point.lat,
      lng: point.lng,
      type: point.type,
      routes: (() => {
        const seen = new Set<string>();
        const uniqueRoutes: {
          id: string;
          shortName: string;
          color: string | null;
          isActive: boolean;
        }[] = [];

        for (const r of point.transitRoutes) {
          if (!seen.has(r.route.id)) {
            seen.add(r.route.id);
            uniqueRoutes.push({
              id: r.route.id,
              shortName: r.route.shortName,
              color: r.route.color,
              isActive: r.route.isActive,
            });
          }
        }

        return uniqueRoutes;
      })(),
    }));
  }
}
