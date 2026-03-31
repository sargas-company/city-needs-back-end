import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { NotificationType } from '@prisma/client';
import { NotificationsService } from 'src/modules/notifications/notifications.service';

import { LEVEL_UP_EVENT } from './gamification.constants';

interface LevelUpPayload {
  userId: string;
  currentLevel: number;
  totalPoints: number;
}

@Injectable()
export class GamificationListener {
  private readonly logger = new Logger(GamificationListener.name);

  constructor(private readonly notificationsService: NotificationsService) {}

  @OnEvent(LEVEL_UP_EVENT)
  async handleLevelUp(payload: LevelUpPayload): Promise<void> {
    const { userId, currentLevel, totalPoints } = payload;

    try {
      await this.notificationsService.sendToUser({
        userId,
        type: NotificationType.GAMIFICATION_LEVEL_UP,
        data: {
          level: String(currentLevel),
          totalPoints: String(totalPoints),
        },
      });
    } catch (error) {
      this.logger.error(
        `Failed to send level-up notification for userId=${userId}, level=${currentLevel}`,
        error,
      );
    }
  }
}
