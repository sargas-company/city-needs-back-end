import { Test, TestingModule } from '@nestjs/testing';
import { NotificationType } from '@prisma/client';

import { GamificationListener } from '../../src/modules/gamification/gamification.listener';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';

describe('GamificationListener', () => {
  let listener: GamificationListener;
  let notificationsService: { sendToUser: jest.Mock };

  beforeEach(async () => {
    notificationsService = { sendToUser: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GamificationListener,
        { provide: NotificationsService, useValue: notificationsService },
      ],
    }).compile();

    listener = module.get<GamificationListener>(GamificationListener);
  });

  const payload = { userId: 'user-1', currentLevel: 3, totalPoints: 15 };

  // ── handleLevelUp ─────────────────────────────────────────

  describe('handleLevelUp', () => {
    it('should send GAMIFICATION_LEVEL_UP notification', async () => {
      await listener.handleLevelUp(payload);

      expect(notificationsService.sendToUser).toHaveBeenCalledWith({
        userId: 'user-1',
        type: NotificationType.GAMIFICATION_LEVEL_UP,
        data: {
          level: '3',
          totalPoints: '15',
        },
      });
    });

    it('should not throw if sendToUser fails', async () => {
      notificationsService.sendToUser.mockRejectedValue(new Error('push failed'));

      await expect(listener.handleLevelUp(payload)).resolves.not.toThrow();
    });
  });
});
