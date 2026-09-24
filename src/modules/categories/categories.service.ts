import { Injectable, Logger } from '@nestjs/common';
import { BusinessStatus, Category, Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';

import { GetCategoriesQueryDto } from './dto/get-categories-query.dto';

/**
 * How long the loaded category tree is served before it is re-read. An admin
 * edit drops the cache at once on the instance that handled it; the TTL is what
 * bounds staleness on every other instance.
 */
export const CATEGORY_TREE_CACHE_TTL_MS = 60_000;

/** parentId -> ids of its direct children. The tree is two levels deep, so that is all of them. */
type CategoryTree = Map<string, string[]>;

@Injectable()
export class CategoriesService {
  private readonly logger = new Logger(CategoriesService.name);

  private cache: { tree: CategoryTree; expiresAt: number } | null = null;
  private loading: Promise<CategoryTree> | null = null;
  /**
   * Bumped on every invalidation. A read that started before a save must not
   * put its pre-save snapshot into the cache for a whole TTL.
   */
  private generation = 0;

  constructor(private readonly prisma: PrismaService) {}

  async getCategories(query: GetCategoriesQueryDto): Promise<Category[]> {
    const where: Prisma.CategoryWhereInput = {};

    if (query.search) {
      const search = query.search.trim();
      if (search.length > 0) {
        where.OR = [
          { title: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } },
        ];
      }
    }

    if (query.requiresVerification !== undefined) {
      where.requiresVerification = query.requiresVerification;
    }

    if (query.hasGracePeriod !== undefined) {
      where.gracePeriodHours = query.hasGracePeriod ? { not: null } : null;
    }

    if (query.parentId) {
      where.parentId = query.parentId;
    }

    if (query.topLevelOnly) {
      where.parentId = null;
    }

    if (query.selectableOnly) {
      where.isSelectable = true;
    }

    if (query.hasActiveBusinesses) {
      // A parent has no businesses of its own once they moved to its leaves, so it counts
      // as active through its children. For a childless category the second branch is empty.
      const activeBusiness = { some: { status: BusinessStatus.ACTIVE } };

      where.AND = [
        {
          OR: [
            { businesses: activeBusiness },
            { children: { some: { businesses: activeBusiness } } },
          ],
        },
      ];
    }

    return this.prisma.category.findMany({ where });
  }

  /**
   * The category itself plus its subcategories — what a filter by `categoryId` has to match.
   * A leaf, an unknown id and a failed read all resolve to just `[categoryId]`, so a database
   * hiccup narrows search to the exact category instead of breaking it.
   */
  async getCategoryIdsWithDescendants(categoryId: string): Promise<string[]> {
    const tree = await this.getTree();

    return [categoryId, ...(tree.get(categoryId) ?? [])];
  }

  /** Call after any write to the category table. */
  invalidateCache() {
    this.generation += 1;
    this.cache = null;
    this.loading = null;
  }

  /**
   * Serves the cached tree, sharing one in-flight read between concurrent
   * requests. A failed read is logged and answered with an empty tree, but not
   * cached, so the next request tries the database again.
   */
  private getTree(): Promise<CategoryTree> {
    if (this.cache && this.cache.expiresAt > Date.now()) {
      return Promise.resolve(this.cache.tree);
    }

    if (!this.loading) {
      const generation = this.generation;

      const loading = this.readTree()
        .then((tree) => {
          if (generation === this.generation) {
            this.cache = { tree, expiresAt: Date.now() + CATEGORY_TREE_CACHE_TTL_MS };
          }

          return tree;
        })
        .catch((error: unknown) => {
          this.logger.error(
            `Failed to read category tree: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );

          return new Map() as CategoryTree;
        })
        .finally(() => {
          if (this.loading === loading) {
            this.loading = null;
          }
        });

      this.loading = loading;
    }

    return this.loading;
  }

  private async readTree(): Promise<CategoryTree> {
    const rows = await this.prisma.category.findMany({
      where: { parentId: { not: null } },
      select: { id: true, parentId: true },
    });

    const tree: CategoryTree = new Map();

    for (const { id, parentId } of rows) {
      const children = tree.get(parentId!);

      if (children) {
        children.push(id);
      } else {
        tree.set(parentId!, [id]);
      }
    }

    return tree;
  }
}
