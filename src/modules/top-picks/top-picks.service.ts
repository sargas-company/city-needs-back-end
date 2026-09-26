import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { BusinessStatus, BusinessVerificationStatus, Prisma } from '@prisma/client';
import { CITIES } from 'src/common/config/cities.config';
import { BusinessCardDto } from 'src/modules/business/public/dto/business-card.dto';
import { mapBusinessCard } from 'src/modules/business/public/mappers/map-business-card';
import { PrismaService } from 'src/prisma/prisma.service';

import { CreateTopPickGroupDto } from './dto/create-top-pick-group.dto';
import { GetTopPickGroupsQueryDto } from './dto/get-top-pick-groups-query.dto';

@Injectable()
export class TopPicksService {
  private readonly logger = new Logger(TopPicksService.name);

  constructor(private readonly prisma: PrismaService) {}

  private static readonly MAX_ITEMS = 10;

  private static readonly GROUP_INCLUDE = {
    items: {
      orderBy: { position: 'asc' as const },
      include: {
        business: {
          select: {
            id: true,
            name: true,
            logo: { select: { url: true } },
          },
        },
      },
    },
  } satisfies Prisma.TopPickGroupInclude;

  private static readonly BUSINESS_SELECT = {
    id: true,
    name: true,
    status: true,
    price: true,
    ratingAvg: true,
    ratingCount: true,
    serviceOnSite: true,
    serviceInStudio: true,
    logo: { select: { url: true } },
    address: { select: { city: true } },
    location: { select: { lat: true, lng: true } },
    category: { select: { id: true, title: true, slug: true } },
    businessCategories: { select: { category: { select: { id: true, title: true, slug: true } } } },
    verifications: {
      where: { status: BusinessVerificationStatus.APPROVED },
      take: 1,
      select: { id: true },
    },
  };

  private normalizeCity(value: string): string {
    return value.trim().toLowerCase();
  }

  private resolveCity(cityCode: string): string {
    const city =
      cityCode && Object.keys(CITIES).find((c) => c.toLowerCase() === cityCode.toLowerCase());

    if (!city) {
      throw new BadRequestException(`Invalid cityCode. Allowed: ${Object.keys(CITIES).join(', ')}`);
    }

    return city;
  }

  private shuffleArray<T>(arr: T[]): T[] {
    const result = [...arr];
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  private formatBusinessCard(
    business: {
      id: string;
      name: string;
      price: number | null;
      ratingAvg: number;
      ratingCount: number;
      serviceOnSite: boolean;
      serviceInStudio: boolean;
      logo: { url: string } | null;
      address: { city: string } | null;
      location: { lat: number; lng: number } | null;
      category: { id: string; title: string; slug: string };
      businessCategories: { category: { id: string; title: string; slug: string } }[];
    },
    isSaved: boolean,
    isVerified: boolean,
  ): BusinessCardDto {
    return mapBusinessCard(business, { isSaved, isVerified });
  }

  async getPublicTopPicks(
    cityCode: string,
    userId?: string | null,
  ): Promise<{
    cityCode: string;
    source: 'GROUP' | 'FALLBACK' | 'MIXED';
    items: BusinessCardDto[];
  }> {
    const city = this.resolveCity(cityCode);
    const now = new Date();

    const group = await this.prisma.topPickGroup.findFirst({
      where: {
        cityCode: city,
        isActive: true,
        startAt: { lte: now },
        endAt: { gte: now },
      },
      include: {
        items: {
          orderBy: { position: 'asc' },
          include: {
            business: {
              // `ownerUserId` only here, not in the shared select: the admin view has no use for it.
              select: { ...TopPicksService.BUSINESS_SELECT, ownerUserId: true },
            },
          },
        },
      },
    });

    type BusinessForCard = {
      id: string;
      name: string;
      price: number | null;
      ratingAvg: number;
      ratingCount: number;
      serviceOnSite: boolean;
      serviceInStudio: boolean;
      logo: { url: string } | null;
      address: { city: string } | null;
      location: { lat: number; lng: number } | null;
      category: { id: string; title: string; slug: string };
      businessCategories: { category: { id: string; title: string; slug: string } }[];
      isVerified: boolean;
    };

    const groupBusinesses: BusinessForCard[] = group
      ? group.items
          .filter(
            // TODO: verification filter is temporarily disabled — uncomment the second condition to re-enable
            (item) =>
              item.business.status === BusinessStatus.ACTIVE &&
              // The viewer's own business is never one of their top picks, even when an admin put it
              // in the group — same ownership rule as business search. Its slot goes to the fallback.
              (!userId || item.business.ownerUserId !== userId),
            // && item.business.verifications.length > 0,
          )
          .map((item) => ({
            id: item.business.id,
            name: item.business.name,
            price: item.business.price,
            ratingAvg: item.business.ratingAvg,
            ratingCount: item.business.ratingCount,
            serviceOnSite: item.business.serviceOnSite,
            serviceInStudio: item.business.serviceInStudio,
            logo: item.business.logo,
            address: item.business.address,
            location: item.business.location,
            category: item.business.category,
            businessCategories: item.business.businessCategories,
            isVerified: item.business.verifications.length > 0,
          }))
      : [];

    const needed = Math.max(0, TopPicksService.MAX_ITEMS - groupBusinesses.length);
    let fallbackBusinesses: BusinessForCard[] = [];

    if (needed > 0) {
      const excludeIds = groupBusinesses.map((b) => b.id);

      const fetched = await this.prisma.business.findMany({
        where: {
          status: BusinessStatus.ACTIVE,
          address: { city: { equals: city, mode: 'insensitive' } },
          verifications: {
            some: { status: BusinessVerificationStatus.APPROVED },
          },
          ...(excludeIds.length > 0 && { id: { notIn: excludeIds } }),
          ...(userId && { ownerUserId: { not: userId } }),
        },
        select: {
          id: true,
          name: true,
          price: true,
          ratingAvg: true,
          ratingCount: true,
          serviceOnSite: true,
          serviceInStudio: true,
          logo: { select: { url: true } },
          address: { select: { city: true } },
          location: { select: { lat: true, lng: true } },
          category: { select: { id: true, title: true, slug: true } },
          businessCategories: {
            select: { category: { select: { id: true, title: true, slug: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: needed,
      });

      // Selected by `verifications.some(APPROVED)`, so every fallback item is verified.
      fallbackBusinesses = fetched.map((b) => ({ ...b, isVerified: true }));
    }

    const allBusinesses = [...groupBusinesses, ...fallbackBusinesses].slice(
      0,
      TopPicksService.MAX_ITEMS,
    );

    // Get saved business IDs for the user
    const savedBusinessIds = new Set<string>();
    if (userId && allBusinesses.length > 0) {
      const savedRecords = await this.prisma.savedBusiness.findMany({
        where: {
          userId,
          businessId: { in: allBusinesses.map((b) => b.id) },
        },
        select: { businessId: true },
      });
      savedRecords.forEach((r) => savedBusinessIds.add(r.businessId));
    }

    const items = allBusinesses.map((b) =>
      this.formatBusinessCard(b, savedBusinessIds.has(b.id), b.isVerified),
    );

    let source: 'GROUP' | 'FALLBACK' | 'MIXED';
    if (groupBusinesses.length > 0 && fallbackBusinesses.length > 0) {
      source = 'MIXED';
    } else if (groupBusinesses.length > 0) {
      source = 'GROUP';
    } else {
      source = 'FALLBACK';
    }

    return { cityCode: city, source, items };
  }

  async getTopPicks(cityCode: string): Promise<{
    source: 'TOP_PICKS' | 'FALLBACK' | 'MIXED';
    items: BusinessCardDto[];
  }> {
    const city = this.resolveCity(cityCode);
    const now = new Date();

    const group = await this.prisma.topPickGroup.findFirst({
      where: {
        cityCode: city,
        isActive: true,
        startAt: { lte: now },
        endAt: { gte: now },
      },
      include: {
        items: {
          orderBy: { position: 'asc' },
          include: {
            business: {
              select: TopPicksService.BUSINESS_SELECT,
            },
          },
        },
      },
    });

    type BusinessItem = Awaited<
      ReturnType<
        typeof this.prisma.business.findMany<{ select: typeof TopPicksService.BUSINESS_SELECT }>
      >
    >[number];

    const topPickBusinesses: BusinessItem[] = group
      ? group.items
          .filter((item) => item.business.status === BusinessStatus.ACTIVE)
          .map((item) => item.business)
      : [];

    // Partial shuffle: keep first 3 in order, shuffle rest
    let shuffledTopPicks: BusinessItem[];
    if (topPickBusinesses.length > 3) {
      const head = topPickBusinesses.slice(0, 3);
      const tail = this.shuffleArray(topPickBusinesses.slice(3));
      shuffledTopPicks = [...head, ...tail];
    } else {
      shuffledTopPicks = topPickBusinesses;
    }

    const needed = Math.max(0, TopPicksService.MAX_ITEMS - shuffledTopPicks.length);
    let fallbackBusinesses: BusinessItem[] = [];

    if (needed > 0) {
      const excludeIds = shuffledTopPicks.map((b) => b.id);

      const fetched = await this.prisma.business.findMany({
        where: {
          status: BusinessStatus.ACTIVE,
          address: { city: { equals: city, mode: 'insensitive' } },
          logoId: { not: null },
          verifications: {
            some: { status: BusinessVerificationStatus.APPROVED },
          },
          ...(excludeIds.length > 0 && { id: { notIn: excludeIds } }),
        },
        select: TopPicksService.BUSINESS_SELECT,
        orderBy: [{ ratingAvg: 'desc' }, { ratingCount: 'desc' }],
        take: needed * 2,
      });

      fallbackBusinesses = this.shuffleArray(fetched).slice(0, needed);
    }

    const allBusinesses = [...shuffledTopPicks, ...fallbackBusinesses].slice(
      0,
      TopPicksService.MAX_ITEMS,
    );
    const items = allBusinesses.map((b) =>
      this.formatBusinessCard(b, false, b.verifications.length > 0),
    );

    let source: 'TOP_PICKS' | 'FALLBACK' | 'MIXED';
    if (shuffledTopPicks.length > 0 && fallbackBusinesses.length > 0) {
      source = 'MIXED';
    } else if (shuffledTopPicks.length > 0) {
      source = 'TOP_PICKS';
    } else {
      source = 'FALLBACK';
    }

    return { source, items };
  }

  async createTopPickGroup(dto: CreateTopPickGroupDto) {
    const { cityCode, startAt, endAt, items } = dto;

    const normalizedCity = Object.keys(CITIES).find(
      (c) => c.toLowerCase() === cityCode.toLowerCase(),
    );

    if (!normalizedCity) {
      throw new BadRequestException(`Invalid cityCode. Allowed: ${Object.keys(CITIES).join(', ')}`);
    }

    const city = normalizedCity;

    const start = new Date(startAt);
    const end = new Date(endAt);

    if (start >= end) {
      throw new BadRequestException('startAt must be before endAt');
    }

    const MAX_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
    if (end.getTime() - start.getTime() > MAX_DURATION_MS) {
      throw new BadRequestException('Top Picks duration cannot exceed 7 days');
    }

    const businessIds = items.map((i) => i.businessId);
    if (new Set(businessIds).size !== businessIds.length) {
      throw new BadRequestException('Duplicate businessId in items');
    }

    const positions = items.map((i) => i.position);
    const sorted = [...positions].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i] !== i + 1) {
        throw new BadRequestException('Positions must be sequential starting from 1');
      }
    }

    const businesses = await this.prisma.business.findMany({
      where: { id: { in: businessIds } },
      select: { id: true, status: true, address: { select: { city: true } } },
    });

    if (businesses.length !== businessIds.length) {
      const found = new Set(businesses.map((b) => b.id));
      const missing = businessIds.filter((id) => !found.has(id));
      throw new NotFoundException(`Businesses not found: ${missing.join(', ')}`);
    }

    const inactive = businesses.filter((b) => b.status !== BusinessStatus.ACTIVE);
    if (inactive.length > 0) {
      throw new BadRequestException(
        `Businesses not active: ${inactive.map((b) => b.id).join(', ')}`,
      );
    }

    const normalizedCityCode = this.normalizeCity(city);
    for (const b of businesses) {
      if (!b.address || this.normalizeCity(b.address.city) !== normalizedCityCode) {
        throw new BadRequestException(`Business ${b.id} does not belong to city ${city}`);
      }
    }

    const overlapping = await this.prisma.topPickGroup.findFirst({
      where: {
        cityCode: city,
        startAt: { lt: end },
        endAt: { gt: start },
      },
      select: { id: true },
    });

    if (overlapping) {
      throw new ConflictException('Top Picks group overlaps with existing group');
    }

    const now = new Date();
    const startsInFuture = start > now;

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (!startsInFuture) {
          await tx.topPickGroup.updateMany({
            where: { cityCode: city, isActive: true },
            data: { isActive: false },
          });
        }

        const group = await tx.topPickGroup.create({
          data: {
            cityCode: city,
            startAt: start,
            endAt: end,
            isActive: !startsInFuture,
          },
        });

        await tx.topPickItem.createMany({
          data: items.map((item) => ({
            groupId: group.id,
            businessId: item.businessId,
            position: item.position,
          })),
          skipDuplicates: false,
        });

        return tx.topPickGroup.findUniqueOrThrow({
          where: { id: group.id },
          include: {
            items: {
              orderBy: { position: 'asc' },
            },
          },
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Active Top Picks group already exists for this city');
      }
      throw error;
    }
  }

  async getGroups(query: GetTopPickGroupsQueryDto) {
    const { page = 1, limit = 10, cityCode, isActive } = query;
    const safeLimit = Math.min(limit, 50);

    const where: Prisma.TopPickGroupWhereInput = {
      ...(cityCode !== undefined && { cityCode: this.resolveCity(cityCode) }),
      ...(isActive !== undefined && { isActive }),
    };

    const [items, total] = await Promise.all([
      this.prisma.topPickGroup.findMany({
        where,
        include: TopPicksService.GROUP_INCLUDE,
        orderBy: [{ isActive: 'desc' }, { startAt: 'desc' }],
        skip: (page - 1) * safeLimit,
        take: safeLimit,
      }),
      this.prisma.topPickGroup.count({ where }),
    ]);

    return {
      items,
      meta: {
        total,
        page,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async getGroupById(id: string) {
    return this.prisma.topPickGroup.findUniqueOrThrow({
      where: { id },
      include: TopPicksService.GROUP_INCLUDE,
    });
  }

  async deactivateGroup(id: string) {
    await this.prisma.topPickGroup.findUniqueOrThrow({
      where: { id },
      select: { id: true },
    });

    return this.prisma.topPickGroup.update({
      where: { id },
      data: { isActive: false },
      include: TopPicksService.GROUP_INCLUDE,
    });
  }

  async activateGroup(id: string) {
    const group = await this.prisma.topPickGroup.findUniqueOrThrow({
      where: { id },
      select: { id: true, cityCode: true, isActive: true },
    });

    if (group.isActive) {
      return this.prisma.topPickGroup.findUniqueOrThrow({
        where: { id },
        include: TopPicksService.GROUP_INCLUDE,
      });
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.topPickGroup.updateMany({
        where: { cityCode: group.cityCode, isActive: true },
        data: { isActive: false },
      });

      return tx.topPickGroup.update({
        where: { id },
        data: { isActive: true },
        include: TopPicksService.GROUP_INCLUDE,
      });
    });
  }

  async activatePendingGroups(): Promise<number> {
    const now = new Date();

    const pendingGroups = await this.prisma.topPickGroup.findMany({
      where: {
        isActive: false,
        startAt: { lte: now },
        endAt: { gt: now },
      },
      select: { id: true, cityCode: true },
      orderBy: { createdAt: 'desc' },
    });

    const seen = new Set<string>();
    let activated = 0;

    for (const group of pendingGroups) {
      if (seen.has(group.cityCode)) continue;
      seen.add(group.cityCode);

      const activeExists = await this.prisma.topPickGroup.findFirst({
        where: { cityCode: group.cityCode, isActive: true },
        select: { id: true },
      });

      if (!activeExists) {
        await this.prisma.topPickGroup.update({
          where: { id: group.id },
          data: { isActive: true },
        });
        activated++;
        this.logger.log(`Activated pending group ${group.id} for ${group.cityCode}`);
      }
    }

    return activated;
  }

  async cleanupExpiredGroups(): Promise<number> {
    const now = new Date();

    const result = await this.prisma.topPickGroup.updateMany({
      where: {
        isActive: true,
        endAt: { lt: now },
      },
      data: { isActive: false },
    });

    this.logger.log(`Top Picks cleanup: deactivated ${result.count} expired groups`);

    return result.count;
  }
}
