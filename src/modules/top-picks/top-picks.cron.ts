import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { TopPicksService } from './top-picks.service';

@Injectable()
export class TopPicksCron {
  private readonly logger = new Logger(TopPicksCron.name);

  constructor(private readonly topPicksService: TopPicksService) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async handleGroups(): Promise<void> {
    try {
      const deactivated = await this.topPicksService.cleanupExpiredGroups();
      this.logger.log(`Cleanup finished: ${deactivated} groups deactivated`);

      const activated = await this.topPicksService.activatePendingGroups();
      this.logger.log(`Activation finished: ${activated} groups activated`);
    } catch (error) {
      this.logger.error('Failed to process Top Picks groups', error);
    }
  }
}
