import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { APP_CONFIG, AppConfig } from './config';

/**
 * Optional Redis connection. Redis backs distributed rate limiting; when it is
 * not configured or unreachable the app keeps working with in-memory limits.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis | null;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    if (!config.redisUrl) {
      this.client = null;
      return;
    }
    this.client = new Redis(config.redisUrl, {
      lazyConnect: false,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (times) => Math.min(times * 500, 10_000),
    });
    this.client.on('error', (e) => this.logger.warn(`Redis: ${e.message}`));
  }

  get available(): boolean {
    return this.client?.status === 'ready';
  }

  async ping(): Promise<'ok' | 'unavailable'> {
    if (!this.client) return 'unavailable';
    try {
      return (await this.client.ping()) === 'PONG' ? 'ok' : 'unavailable';
    } catch {
      return 'unavailable';
    }
  }

  async onModuleDestroy() {
    this.client?.disconnect();
  }
}
