import { GamificationEventType } from '@prisma/client';

export const EVENT_POINTS: Record<GamificationEventType, number> = {
  [GamificationEventType.COMPLETED_BOOKING]: 2,
  [GamificationEventType.RATING_AFTER_BOOKING]: 1,
  [GamificationEventType.PROFILE_COMPLETION]: 1,
};

export const LEVEL_THRESHOLDS: { level: number; minPoints: number }[] = [
  { level: 5, minPoints: 35 },
  { level: 4, minPoints: 20 },
  { level: 3, minPoints: 10 },
  { level: 2, minPoints: 5 },
  { level: 1, minPoints: 0 },
];

export function calculateLevel(totalPoints: number): number {
  for (const { level, minPoints } of LEVEL_THRESHOLDS) {
    if (totalPoints >= minPoints) return level;
  }
  return 1;
}

export function getNextLevelThreshold(currentLevel: number): number | null {
  const next = LEVEL_THRESHOLDS.find((t) => t.level === currentLevel + 1);
  return next ? next.minPoints : null;
}

export const LEVEL_UP_EVENT = 'gamification.level-up';
