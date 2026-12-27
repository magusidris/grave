import { env, redisKey } from "../env";
import { AppError, tooManyRequests } from "../lib/errors";
import { sha256Hex } from "../lib/crypto";
import { redis } from "../redis";

/**
 * Fixed-window rate limit di Redis. Identity di-hash agar email/IP tidak tersimpan mentah di key.
 * Bila Redis gagal, rate limit fail-open agar API tetap melayani; sesi tetap fail-closed.
 */
export async function enforceRateLimit(
  scope: string,
  identity: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  if (env.rateLimitDisabled) return;
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  const key = redisKey("rl", scope, sha256Hex(identity).slice(0, 20), String(bucket));
  try {
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, windowSeconds + 5);
    if (count > limit) {
      const ttl = await redis.ttl(key);
      throw tooManyRequests("Terlalu banyak permintaan. Coba lagi beberapa saat lagi.", Math.max(ttl, 1));
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    // Fail-open: Redis down tidak boleh memblokir seluruh API; readiness akan gagal.
  }
}
