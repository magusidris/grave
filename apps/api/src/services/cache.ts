import { redisKey } from "../env";
import { redis } from "../redis";

const CACHE_KEYS = [redisKey("cache", "public", "site"), redisKey("cache", "dashboard")];

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const raw = await redis.get(redisKey("cache", key));
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  try {
    await redis.set(redisKey("cache", key), JSON.stringify(value), "EX", ttlSeconds);
  } catch {
    // Cache tidak tersedia bukan alasan menggagalkan permintaan.
  }
}

export async function invalidateCaches(): Promise<void> {
  try {
    if (CACHE_KEYS.length > 0) await redis.del(...CACHE_KEYS);
  } catch {
    // abaikan; cache akan kedaluwarsa sendiri
  }
}
