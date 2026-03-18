import { ConfigService } from '@nestjs/config';

import { RedisService } from '../../src/redis/redis.service';

// Mock ioredis before importing RedisService
jest.mock('ioredis', () => {
  return {
    __esModule: true,
    default: jest.fn().mockImplementation(() => ({
      set: jest.fn(),
      connect: jest.fn().mockResolvedValue(undefined),
      quit: jest.fn().mockResolvedValue(undefined),
      on: jest.fn(),
    })),
  };
});

describe('RedisService', () => {
  let service: RedisService;
  let mockRedisClient: { set: jest.Mock; connect: jest.Mock; quit: jest.Mock; on: jest.Mock };

  beforeEach(() => {
    const configService = {
      get: jest.fn().mockImplementation((key: string, defaultValue: unknown) => defaultValue),
    } as unknown as ConfigService;

    service = new RedisService(configService);

    // Access the private client via the mocked constructor
    const Redis = require('ioredis').default;
    mockRedisClient = Redis.mock.results[Redis.mock.results.length - 1].value;
  });

  it('should return true when key is set successfully (NX)', async () => {
    mockRedisClient.set.mockResolvedValue('OK');

    const result = await service.setNx('test-key', '1', 10);

    expect(result).toBe(true);
    expect(mockRedisClient.set).toHaveBeenCalledWith('test-key', '1', 'EX', 10, 'NX');
  });

  it('should return false when key already exists', async () => {
    mockRedisClient.set.mockResolvedValue(null);

    const result = await service.setNx('test-key', '1', 10);

    expect(result).toBe(false);
  });

  it('should return true on Redis error (fail-open)', async () => {
    mockRedisClient.set.mockRejectedValue(new Error('Connection refused'));

    const result = await service.setNx('test-key', '1', 10);

    expect(result).toBe(true);
  });

  it('should gracefully quit on module destroy', async () => {
    await service.onModuleDestroy();

    expect(mockRedisClient.quit).toHaveBeenCalled();
  });
});
