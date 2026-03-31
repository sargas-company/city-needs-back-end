import {
  calculateLevel,
  getNextLevelThreshold,
} from '../../src/modules/gamification/gamification.constants';

describe('gamification constants', () => {
  // ── calculateLevel ────────────────────────────────────────

  describe('calculateLevel', () => {
    it.each([
      [0, 1],
      [4, 1],
      [5, 2],
      [9, 2],
      [10, 3],
      [19, 3],
      [20, 4],
      [34, 4],
      [35, 5],
      [100, 5],
    ])('should return level %i → %i', (points, expectedLevel) => {
      expect(calculateLevel(points)).toBe(expectedLevel);
    });
  });

  // ── getNextLevelThreshold ─────────────────────────────────

  describe('getNextLevelThreshold', () => {
    it.each([
      [1, 5],
      [2, 10],
      [3, 20],
      [4, 35],
    ])('level %i → next threshold %i', (level, expected) => {
      expect(getNextLevelThreshold(level)).toBe(expected);
    });

    it('should return null for max level', () => {
      expect(getNextLevelThreshold(5)).toBeNull();
    });
  });
});
