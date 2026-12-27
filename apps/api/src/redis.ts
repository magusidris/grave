import IORedis from "ioredis";
import { env } from "./env";

/** Klien Redis untuk sesi, rate limit, dan cache. */
export const redis = new IORedis(env.redisUrl, {
  maxRetriesPerRequest: 1,
  connectTimeout: 3000,
  enableOfflineQueue: false,
  lazyConnect: false,
});

redis.on("error", () => {
  // Error koneksi dilaporkan lewat readiness dan log aplikasi; jangan crash proses.
});

export async function redisPing(): Promise<boolean> {
  try {
    const result = await redis.ping();
    return result === "PONG";
  } catch {
    return false;
  }
}

/** Koneksi terpisah untuk BullMQ (wajib maxRetriesPerRequest: null). */
export function createQueueConnection() {
  const conn = new IORedis(env.redisUrl, {
    maxRetriesPerRequest: null,
    connectTimeout: 5000,
  });
  conn.on("error", () => {});
  return conn;
}

export async function closeRedis(): Promise<void> {
  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
}
