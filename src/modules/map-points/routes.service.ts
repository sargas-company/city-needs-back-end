import { Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class RoutesService {
  constructor(private readonly prisma: PrismaService) {}

  async findById(routeId: string) {
    const route = await this.prisma.transitRoute.findUnique({
      where: { id: routeId },
      select: {
        id: true,
        shortName: true,
        longName: true,
        color: true,
        isActive: true,
        shapes: {
          select: { polyline: true },
          orderBy: { shapeId: 'asc' },
        },
      },
    });

    if (!route) {
      throw new NotFoundException('Route not found');
    }

    return {
      ...route,
      shapes: route.shapes.map((s) => s.polyline),
    };
  }
}
