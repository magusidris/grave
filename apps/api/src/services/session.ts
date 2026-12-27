import { env, redisKey } from "../env";
import { randomToken, sha256Hex } from "../lib/crypto";
import { redis } from "../redis";

export const SESSION_TTL_SECONDS = 12 * 60 * 60;

export function sessionCookieHeader(token: string, maxAge: number): string {
  return [
    `${env.sessionCookieName}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
    env.isProduction ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

export interface SessionUser {
  id: string;
  site_id: string;
  name: string;
  email: string;
  role: string;
}

export interface IssuedSession {
  token: string;
  expiresAt: Date;
}

/** Buat sesi Redis (`psr:sess:<sha256>`) dan catat di indeks sesi pengguna (`psr:usess:<id>`). */
export async function issueSession(user: SessionUser): Promise<IssuedSession> {
  const token = randomToken(32);
  const hash = sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await redis.set(redisKey("sess", hash), user.id, "EX", SESSION_TTL_SECONDS);
  await redis.sadd(redisKey("usess", user.id), hash);
  await redis.expire(redisKey("usess", user.id), SESSION_TTL_SECONDS);
  return { token, expiresAt };
}

export async function revokeSessionToken(token: string, userId?: string | null): Promise<void> {
  const hash = sha256Hex(token);
  await redis.del(redisKey("sess", hash)).catch(() => {});
  if (userId) await redis.srem(redisKey("usess", userId), hash).catch(() => {});
}

export function sessionPayload(user: SessionUser) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, siteId: user.site_id };
}
