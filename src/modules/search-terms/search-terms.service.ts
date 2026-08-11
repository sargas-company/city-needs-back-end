import { Injectable, Logger } from '@nestjs/common';
import { parseSearchTerms } from 'src/common/utils/normalize-search-term.util';
import { PrismaService } from 'src/prisma/prisma.service';

import { UpdateSearchTermsDto } from './dto/update-search-terms.dto';

@Injectable()
export class SearchTermsService {
  private readonly logger = new Logger(SearchTermsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Active terms for the search pipeline. Read on every search request — the
   * table holds a handful of rows behind an index, which is nothing next to the
   * count and list queries the same request already runs, so there is no cache
   * to invalidate and an admin edit takes effect on the very next request.
   *
   * Always resolves to an array, never throws: an empty table (admin removed
   * every term) and a failed read both just mean "no generic terms this
   * request" — callers already treat an empty list as "nothing is generic",
   * so a database hiccup degrades search instead of breaking it.
   */
  async getActiveTerms(): Promise<string[]> {
    try {
      const rows = await this.prisma.genericSearchTerm.findMany({
        select: { term: true },
      });

      return rows.map((row) => row.term);
    } catch (error) {
      this.logger.error(
        `Failed to read generic search terms: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return [];
    }
  }

  async getTerms(): Promise<string[]> {
    try {
      const rows = await this.prisma.genericSearchTerm.findMany({
        select: { term: true },
        orderBy: { term: 'asc' },
      });

      return rows.map((row) => row.term);
    } catch (error) {
      this.logger.error(
        `Failed to read generic search terms: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return [];
    }
  }

  /**
   * Replaces the whole list in one transaction. Deleting by `notIn` instead of
   * wiping the table keeps `createdAt` on terms that survive the edit.
   */
  async replaceAll(dto: UpdateSearchTermsDto): Promise<string[]> {
    const terms = parseSearchTerms(dto.terms);

    await this.prisma.$transaction([
      // `notIn: []` deletes nothing, so clearing the list needs its own branch:
      // an empty `where` is what actually wipes the table.
      this.prisma.genericSearchTerm.deleteMany({
        where: terms.length ? { term: { notIn: terms } } : {},
      }),
      this.prisma.genericSearchTerm.createMany({
        data: terms.map((term) => ({ term })),
        skipDuplicates: true,
      }),
    ]);

    return this.getTerms();
  }
}
