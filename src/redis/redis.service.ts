import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;

  constructor(private readonly config: ConfigService) {
    this.client = new Redis({
      host: this.config.get<string>('REDIS_HOST', 'localhost'),
      port: this.config.get<number>('REDIS_PORT', 6379),
      maxRetriesPerRequest: 3,
      lazyConnect: true,
    });

    this.client.on('error', (err) => {
      this.logger.warn(`Redis connection error: ${String(err)}`);
    });

    this.client.connect().catch((err) => {
      this.logger.warn(`Redis initial connect failed: ${String(err)}`);
    });
  }

  async setNx(key: string, value: string, ttlSec: number): Promise<boolean> {
    try {
      const result = await this.client.set(key, value, 'EX', ttlSec, 'NX');
      return result === 'OK';
    } catch (error) {
      this.logger.warn(`Redis setNx failed: key=${key} error=${String(error)}`);
      return true;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      const result = await this.client.exists(key);
      return result === 1;
    } catch (error) {
      this.logger.warn(`Redis exists failed: key=${key} error=${String(error)}`);
      return false;
    }
  }

  async getJson<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.client.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch (error) {
      this.logger.warn(`Redis getJson failed: key=${key} error=${String(error)}`);
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSec: number): Promise<void> {
    try {
      await this.client.set(key, JSON.stringify(value), 'EX', ttlSec);
    } catch (error) {
      this.logger.warn(`Redis setJson failed: key=${key} error=${String(error)}`);
    }
  }

  async onModuleDestroy() {
    await this.client.quit().catch(() => undefined);
  }
}
