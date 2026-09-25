import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { queueActiveNeedsRematch } from 'src/modules/notifications/need-matching.jobs';
import { PrismaService } from 'src/prisma/prisma.service';

import { CategoriesService } from './categories.service';
import { AdminCategoryDto } from './dto/admin-category.dto';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

const ADMIN_CATEGORY_INCLUDE = {
  _count: { select: { businessCategories: true, needs: true, children: true } },
} satisfies Prisma.CategoryInclude;

type AdminCategoryRow = Prisma.CategoryGetPayload<{ include: typeof ADMIN_CATEGORY_INCLUDE }>;

/** "Hotel & Restaurant" -> "hotel-restaurant", the way the existing slugs were made. */
export function slugifyCategoryTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The admin's write access to the category dictionary. Lives next to `CategoriesService`
 * because every write here has to drop its cached tree, which search and reels resolve
 * subcategories from.
 *
 * Guards the invariants the rest of the code relies on instead of leaving them to the admin:
 * - the tree is two levels deep;
 * - a business sits on a category without children (`resolveBusinessCategorySelection`), so a
 *   category holding businesses cannot become a parent;
 * - a business's additional categories share its primary one's parent, so a category holding
 *   businesses together with other categories cannot change its parent;
 * - a category in use is retired through `isSelectable`, not deleted.
 */
@Injectable()
export class AdminCategoriesService {
  private readonly logger = new Logger(AdminCategoriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: CategoriesService,
    // Only to queue the need rematch a moved category calls for.
    @InjectQueue('notifications')
    private readonly notificationQueue: Queue,
  ) {}

  /** Flat, parents and children alike; the admin builds the tree from `parentId`. */
  async list(): Promise<AdminCategoryDto[]> {
    const rows = await this.prisma.category.findMany({
      include: ADMIN_CATEGORY_INCLUDE,
      orderBy: { title: 'asc' },
    });

    return rows.map(toAdminCategory);
  }

  async create(dto: CreateCategoryDto): Promise<AdminCategoryDto> {
    const slug = dto.slug ?? slugifyCategoryTitle(dto.title);

    if (!slug) {
      throw new BadRequestException('Cannot derive a slug from the title, pass one explicitly');
    }

    const parentId = dto.parentId ?? null;

    const created = await this.prisma
      .$transaction(async (tx) => {
        if (parentId) await assertCanBeParent(tx, parentId);

        return tx.category.create({
          data: { ...dto, slug, parentId },
          include: ADMIN_CATEGORY_INCLUDE,
        });
      })
      .catch(rethrowUniqueViolation);

    this.categories.invalidateCache();

    return toAdminCategory(created);
  }

  async update(id: string, dto: UpdateCategoryDto): Promise<AdminCategoryDto> {
    const { updated, moved } = await this.prisma
      .$transaction(async (tx) => {
        const current = await tx.category.findUnique({
          where: { id },
          select: { id: true, parentId: true, _count: { select: { children: true } } },
        });

        if (!current) throw new NotFoundException('Category not found');

        const moved = dto.parentId !== undefined && dto.parentId !== current.parentId;

        if (moved) await assertCanMove(tx, current, dto.parentId ?? null);

        const updated = await tx.category.update({
          where: { id },
          data: dto,
          include: ADMIN_CATEGORY_INCLUDE,
        });

        return { updated, moved };
      })
      .catch(rethrowUniqueViolation);

    this.categories.invalidateCache();

    // A need posted on a section reaches the section's subcategories, so a moved category
    // changes which businesses active needs match.
    if (moved) await queueActiveNeedsRematch(this.notificationQueue, this.logger);

    return toAdminCategory(updated);
  }

  async remove(id: string): Promise<void> {
    await this.prisma
      .$transaction(async (tx) => {
        const category = await tx.category.findUnique({
          where: { id },
          include: ADMIN_CATEGORY_INCLUDE,
        });

        if (!category) throw new NotFoundException('Category not found');

        const { businessCategories, needs, children } = category._count;

        if (children > 0) {
          throw new ConflictException({
            errorCode: 'CATEGORY_HAS_SUBCATEGORIES',
            message: 'Delete or move its subcategories first',
            childrenCount: children,
          });
        }

        if (businessCategories > 0 || needs > 0) {
          throw new ConflictException({
            errorCode: 'CATEGORY_IN_USE',
            message:
              'Businesses or needs are attached to this category. Move them first, or hide the ' +
              'category from selection instead',
            businessesCount: businessCategories,
            needsCount: needs,
          });
        }

        await tx.category.delete({ where: { id } });
      })
      .catch((error: unknown) => {
        // A business or need attached between the check and the delete; the foreign keys
        // restrict it.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
          throw new ConflictException({
            errorCode: 'CATEGORY_IN_USE',
            message: 'Businesses or needs are attached to this category',
          });
        }
        throw error;
      });

    this.categories.invalidateCache();
  }
}

/** Throws unless `parentId` may take a subcategory. */
async function assertCanBeParent(tx: Prisma.TransactionClient, parentId: string): Promise<void> {
  const parent = await tx.category.findUnique({
    where: { id: parentId },
    select: { parentId: true, _count: { select: { businessCategories: true } } },
  });

  if (!parent) throw new BadRequestException('Parent category does not exist');

  if (parent.parentId !== null) {
    throw new BadRequestException({
      errorCode: 'CATEGORY_TREE_TOO_DEEP',
      message: 'A subcategory cannot have subcategories of its own',
    });
  }

  // Its businesses would end up on a category with children, which no business may sit on:
  // every later save of their categories would fail with "Select a subcategory".
  if (parent._count.businessCategories > 0) {
    throw new ConflictException({
      errorCode: 'PARENT_CATEGORY_HAS_BUSINESSES',
      message: 'Move the businesses of the parent category to a subcategory first',
      businessesCount: parent._count.businessCategories,
    });
  }
}

/**
 * Throws unless the category may move under `nextParentId` (`null` — to the top level).
 *
 * A business sitting on the category alone stays valid wherever it goes. One that sits on it
 * together with other categories does not: they share a parent, and the move splits them —
 * or leaves a top-level primary with additional categories, which is not allowed either.
 */
async function assertCanMove(
  tx: Prisma.TransactionClient,
  category: { id: string; _count: { children: number } },
  nextParentId: string | null,
): Promise<void> {
  if (nextParentId === category.id) {
    throw new BadRequestException('A category cannot be its own parent');
  }

  if (nextParentId !== null && category._count.children > 0) {
    throw new BadRequestException({
      errorCode: 'CATEGORY_TREE_TOO_DEEP',
      message: 'A category with subcategories cannot become a subcategory',
    });
  }

  if (nextParentId !== null) await assertCanBeParent(tx, nextParentId);

  const splitBusinesses = await tx.business.count({
    where: {
      AND: [
        { businessCategories: { some: { categoryId: category.id } } },
        { businessCategories: { some: { categoryId: { not: category.id } } } },
      ],
    },
  });

  if (splitBusinesses > 0) {
    throw new ConflictException({
      errorCode: 'CATEGORY_HAS_MULTI_CATEGORY_BUSINESSES',
      message:
        'Some businesses sit on this category together with other categories of its section. ' +
        'Change their categories first',
      businessesCount: splitBusinesses,
    });
  }
}

function rethrowUniqueViolation(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new ConflictException({
      errorCode: 'CATEGORY_ALREADY_EXISTS',
      message: 'A category with this title or slug already exists',
      fields: error.meta?.target ?? null,
    });
  }
  throw error;
}

function toAdminCategory({ _count, ...category }: AdminCategoryRow): AdminCategoryDto {
  return {
    ...category,
    businessesCount: _count.businessCategories,
    needsCount: _count.needs,
    childrenCount: _count.children,
  };
}
