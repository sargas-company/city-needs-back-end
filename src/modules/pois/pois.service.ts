import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Poi, PoiType, Prisma, Prisma as PrismaNamespace } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

import { GetPoisQueryDto } from './dto/get-pois-query.dto';
import { PoiDetailDto, PoiListItemDto } from './dto/poi-response.dto';
import { findDuplicateCandidate, mergeCategories } from './poi-dedupe.util';

import type { DedupeCandidate, PoiCreateInput } from './poi.types';

@Injectable()
export class PoisService {
  private readonly logger = new Logger(PoisService.name);
  private readonly BOUNDS_MAX_DELTA = 0.025; // ~2.8km

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Gets a list of POIs with filtering and pagination.
   */
  async findMany(query: GetPoisQueryDto): Promise<{ data: PoiListItemDto[]; total: number }> {
    const { city, type, search, limit = 20, offset = 0, minLat, maxLat, minLng, maxLng } = query;

    const where: Prisma.PoiWhereInput = {
      isActive: true,
    };

    if (city) {
      where.city = { equals: city, mode: 'insensitive' };
    }

    if (type) {
      where.type = type;
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ];
    }

    // Bounding box filter (if all 4 coordinates provided)
    const hasBounds =
      minLat !== undefined && maxLat !== undefined && minLng !== undefined && maxLng !== undefined;

    if (hasBounds) {
      if (minLat > maxLat || minLng > maxLng) {
        throw new BadRequestException('Invalid bounds: min must be <= max');
      }

      if (maxLat - minLat > this.BOUNDS_MAX_DELTA || maxLng - minLng > this.BOUNDS_MAX_DELTA) {
        throw new BadRequestException(
          `Bounding box too large (max delta: ${this.BOUNDS_MAX_DELTA})`,
        );
      }

      where.latitude = { gte: minLat, lte: maxLat };
      where.longitude = { gte: minLng, lte: maxLng };
    }

    const [pois, total] = await Promise.all([
      this.prisma.poi.findMany({
        where,
        orderBy: [{ name: 'asc' }],
        skip: offset,
        take: limit,
      }),
      this.prisma.poi.count({ where }),
    ]);

    return {
      data: pois.map((poi) => this.toListItem(poi)),
      total,
    };
  }

  /**
   * Gets a single POI by ID.
   */
  async findOne(id: string): Promise<PoiDetailDto> {
    const poi = await this.prisma.poi.findUnique({
      where: { id },
    });

    if (!poi) {
      throw new NotFoundException(`POI with id ${id} not found`);
    }

    return this.toDetail(poi);
  }

  /**
   * Creates or updates a POI, handling deduplication.
   * Returns { created: true } for new records, { updated: true } for updates,
   * { merged: true } when merged with existing duplicate.
   */
  async upsertPoi(
    input: PoiCreateInput,
  ): Promise<{ poi: Poi; created: boolean; updated: boolean; merged: boolean }> {
    // First, try to find by source + sourceId (exact match)
    const existingBySource = await this.prisma.poi.findUnique({
      where: {
        source_sourceId: {
          source: input.source,
          sourceId: input.sourceId,
        },
      },
    });

    if (existingBySource) {
      // Update existing record
      const updated = await this.prisma.poi.update({
        where: { id: existingBySource.id },
        data: {
          name: input.name,
          normalizedName: input.normalizedName,
          latitude: input.latitude,
          longitude: input.longitude,
          type: input.type,
          subtype: input.subtype ?? existingBySource.subtype,
          description: input.description ?? existingBySource.description,
          address: input.address ?? existingBySource.address,
          postalCode: input.postalCode ?? existingBySource.postalCode,
          district: input.district ?? existingBySource.district,
          website: input.website ?? existingBySource.website,
          phone: input.phone ?? existingBySource.phone,
          categoriesRaw: mergeCategories(existingBySource.categoriesRaw, input.categoriesRaw),
          raw: (input.raw ?? undefined) as PrismaNamespace.InputJsonValue | undefined,
          dedupeKey: input.dedupeKey,
          importBatchId: input.importBatchId,
        },
      });

      return { poi: updated, created: false, updated: true, merged: false };
    }

    // Check for potential duplicates by city, type, and approximate location
    const candidates = await this.findDedupeCandidates(
      input.city,
      input.type,
      input.latitude,
      input.longitude,
    );

    const duplicate = findDuplicateCandidate(
      input.normalizedName,
      input.type,
      input.latitude,
      input.longitude,
      candidates,
    );

    if (duplicate) {
      // Merge with existing duplicate
      const existingDupe = await this.prisma.poi.findUnique({
        where: { id: duplicate.id },
      });

      if (existingDupe) {
        const merged = await this.prisma.poi.update({
          where: { id: duplicate.id },
          data: {
            // Prefer non-null values
            description: input.description ?? existingDupe.description,
            address: input.address ?? existingDupe.address,
            postalCode: input.postalCode ?? existingDupe.postalCode,
            district: input.district ?? existingDupe.district,
            website: input.website ?? existingDupe.website,
            phone: input.phone ?? existingDupe.phone,
            categoriesRaw: mergeCategories(duplicate.categoriesRaw, input.categoriesRaw),
            // Keep the raw as JSON merge if both exist
            raw: (input.raw ?? existingDupe.raw ?? undefined) as
              | PrismaNamespace.InputJsonValue
              | undefined,
            importBatchId: input.importBatchId,
          },
        });

        this.logger.debug(
          `Merged POI "${input.name}" with existing "${existingDupe.name}" (id: ${duplicate.id})`,
        );

        return { poi: merged, created: false, updated: false, merged: true };
      }
    }

    // Create new record
    const created = await this.prisma.poi.create({
      data: {
        source: input.source,
        sourceId: input.sourceId,
        city: input.city,
        province: input.province,
        country: input.country,
        name: input.name,
        normalizedName: input.normalizedName,
        latitude: input.latitude,
        longitude: input.longitude,
        type: input.type,
        subtype: input.subtype,
        description: input.description,
        address: input.address,
        postalCode: input.postalCode,
        district: input.district,
        website: input.website,
        phone: input.phone,
        categoriesRaw: input.categoriesRaw,
        raw: (input.raw ?? undefined) as PrismaNamespace.InputJsonValue | undefined,
        dedupeKey: input.dedupeKey,
        importBatchId: input.importBatchId,
      },
    });

    return { poi: created, created: true, updated: false, merged: false };
  }

  /**
   * Finds potential duplicate candidates by city, type, and approximate location.
   */
  private async findDedupeCandidates(
    city: string,
    type: PoiType,
    lat: number,
    lon: number,
  ): Promise<DedupeCandidate[]> {
    // Search within ~1km box for potential duplicates
    const latDelta = 0.01; // ~1.1km
    const lonDelta = 0.015; // ~1.1km at this latitude

    const candidates = await this.prisma.poi.findMany({
      where: {
        city: { equals: city, mode: 'insensitive' },
        type,
        latitude: { gte: lat - latDelta, lte: lat + latDelta },
        longitude: { gte: lon - lonDelta, lte: lon + lonDelta },
      },
      select: {
        id: true,
        normalizedName: true,
        latitude: true,
        longitude: true,
        type: true,
        categoriesRaw: true,
      },
    });

    return candidates;
  }

  /**
   * Maps Poi entity to list item DTO.
   */
  private toListItem(poi: Poi): PoiListItemDto {
    return {
      id: poi.id,
      name: poi.name,
      city: poi.city,
      lat: poi.latitude,
      lon: poi.longitude,
      type: poi.type,
      subtype: poi.subtype,
      description: poi.description,
      address: poi.address,
      website: poi.website,
      imageUrl: poi.imageUrl,
    };
  }

  /**
   * Maps Poi entity to detail DTO.
   */
  private toDetail(poi: Poi): PoiDetailDto {
    return {
      id: poi.id,
      name: poi.name,
      city: poi.city,
      lat: poi.latitude,
      lon: poi.longitude,
      type: poi.type,
      subtype: poi.subtype,
      description: poi.description,
      address: poi.address,
      website: poi.website,
      imageUrl: poi.imageUrl,
      province: poi.province,
      country: poi.country,
      postalCode: poi.postalCode,
      district: poi.district,
      phone: poi.phone,
      categoriesRaw: poi.categoriesRaw,
      createdAt: poi.createdAt,
      updatedAt: poi.updatedAt,
    };
  }
}
