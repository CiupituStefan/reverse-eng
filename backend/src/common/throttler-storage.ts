import { Injectable } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { RedisService } from './redis.service';

interface Rec {
  hits: number;
  expiresAt: number;
  blockedUntil: number;
}

/**
 * Throttler storage that uses Redis when available (shared across instances)
 * and falls back to process memory otherwise.
 */
@Injectable()
export class HybridThrottlerStorage implements ThrottlerStorage {
  private readonly memory = new Map<string, Rec>();

  constructor(private readonly redis: RedisService) {}

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string) {
    const k = `custos:rl:${throttlerName}:${key}`;
    if (this.redis.available && this.redis.client) {
      try {
        return await this.incrementRedis(k, ttl, limit, blockDuration);
      } catch {
        /* fall through to memory */
      }
    }
    return this.incrementMemory(k, ttl, limit, blockDuration);
  }

  private async incrementRedis(k: string, ttl: number, limit: number, blockDuration: number) {
    const r = this.redis.client!;
    const blockKey = `${k}:block`;
    const blockTtl = await r.pttl(blockKey);
    if (blockTtl > 0) {
      return { totalHits: limit + 1, timeToExpire: Math.ceil(blockTtl / 1000), isBlocked: true, timeToBlockExpire: Math.ceil(blockTtl / 1000) };
    }
    const res = await r.multi().incr(k).pttl(k).exec();
    const hits = Number(res?.[0]?.[1] ?? 1);
    let pttl = Number(res?.[1]?.[1] ?? -1);
    if (pttl < 0) {
      await r.pexpire(k, ttl);
      pttl = ttl;
    }
    if (hits > limit) {
      await r.set(blockKey, '1', 'PX', blockDuration);
      return { totalHits: hits, timeToExpire: Math.ceil(pttl / 1000), isBlocked: true, timeToBlockExpire: Math.ceil(blockDuration / 1000) };
    }
    return { totalHits: hits, timeToExpire: Math.ceil(pttl / 1000), isBlocked: false, timeToBlockExpire: 0 };
  }

  private incrementMemory(k: string, ttl: number, limit: number, blockDuration: number) {
    const now = Date.now();
    let rec = this.memory.get(k);
    if (rec && rec.blockedUntil > now) {
      const s = Math.ceil((rec.blockedUntil - now) / 1000);
      return { totalHits: rec.hits, timeToExpire: s, isBlocked: true, timeToBlockExpire: s };
    }
    if (!rec || rec.expiresAt <= now) {
      rec = { hits: 0, expiresAt: now + ttl, blockedUntil: 0 };
      this.memory.set(k, rec);
    }
    rec.hits += 1;
    if (this.memory.size > 50_000) this.sweep(now);
    if (rec.hits > limit) {
      rec.blockedUntil = now + blockDuration;
      return { totalHits: rec.hits, timeToExpire: Math.ceil((rec.expiresAt - now) / 1000), isBlocked: true, timeToBlockExpire: Math.ceil(blockDuration / 1000) };
    }
    return { totalHits: rec.hits, timeToExpire: Math.ceil((rec.expiresAt - now) / 1000), isBlocked: false, timeToBlockExpire: 0 };
  }

  private sweep(now: number) {
    for (const [k, v] of this.memory) if (v.expiresAt <= now && v.blockedUntil <= now) this.memory.delete(k);
  }
}
