import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { User } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { RedisService } from 'src/redis/redis.service';

import { CreateReelViewDto } from './dto/create-reel-view.dto';

const VIEW_DEDUP_TTL_SEC = 10;

@Injectable()
export class ViewsService {
  private readonly logger = new Logger(ViewsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async trackView(user: User, reelId: string, dto: CreateReelViewDto) {
    if (typeof dto.watchTimeSec !== 'number' || dto.watchTimeSec <= 0) {
      return;
    }

    const reel = await this.prisma.reel.findUnique({
      where: { id: reelId },
      select: { id: true, durationSeconds: true, business: { select: { ownerUserId: true } } },
    });

    if (!reel) {
      throw new NotFoundException('Reel not found');
    }

    // The owner watching their own reel would inflate its analytics. Dropped silently rather than
    // rejected: the client fires this in the background and has nothing to do with an error.
    if (reel.business.ownerUserId === user.id) {
      return;
    }

    let watchTimeSec = dto.watchTimeSec;

    if (reel.durationSeconds != null) {
      const max = reel.durationSeconds + 2;
      watchTimeSec = Math.min(watchTimeSec, max);
    }

    if (dto.watchTimeSec !== watchTimeSec) {
      this.logger.debug(
        `watchTime clamped: userId=${user.id} reelId=${reelId} original=${dto.watchTimeSec} clamped=${watchTimeSec}`,
      );
    }

    if (watchTimeSec < 3) {
      return;
    }

    const key = `reel:view:v1:${user.id}:${reelId}`;
    const wasSet = await this.redis.setNx(key, '1', VIEW_DEDUP_TTL_SEC);
    if (!wasSet) {
      this.logger.debug(`trackView dedup: userId=${user.id} reelId=${reelId} — skipped`);
      return;
    }

    const completed =
      reel.durationSeconds != null ? watchTimeSec >= reel.durationSeconds * 0.9 : false;

    this.logger.debug(
      `trackView: userId=${user.id} reelId=${reelId} watchTimeSec=${watchTimeSec} completed=${completed} source=${dto.source ?? 'none'}`,
    );

    await this.prisma.reelViewEvent.create({
      data: {
        reelId,
        viewerUserId: user.id,
        sessionId: dto.sessionId ?? null,
        watchTimeSec,
        completed,
        source: dto.source ?? null,
      },
    });
  }
}
