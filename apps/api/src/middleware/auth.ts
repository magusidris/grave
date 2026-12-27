import { env, redisKey } from "../env";
import { AppError, forbidden, unauthorized } from "../lib/errors";
import { readCookie, sha256Hex } from "../lib/crypto";
import { sql } from "../db/client";
import { redis } from "../redis";

export type Role = "developer" | "owner" | "manager" | "finance";

export interface Actor {
  id: string;
  siteId: string;
  name: string;
  email: string;
  role: Role;
}

export const ALL_ROLES: readonly Role[] = ["developer", "owner", "manager", "finance"];
export const FINANCE_ROLES: readonly Role[] = ["developer", "owner", "finance"];
export const OPERATIONS_ROLES: readonly Role[] = ["developer", "owner", "manager"];
export const ADMIN_ROLES: readonly Role[] = ["developer", "owner"];

export function extractToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (header?.toLowerCase().startsWith("bearer ")) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  return readCookie(request.headers.get("cookie"), env.sessionCookieName);
}

export function sessionRedisKey(token: string): string {
  return redisKey("sess", sha256Hex(token));
}

export function requestIp(request: Request, server?: { requestIP?: (req: Request) => { address: string } | null }): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  try {
    const addr = server?.requestIP?.(request)?.address;
    if (addr) return addr;
  } catch {
    // abaikan
  }
  return "unknown";
}

export async function requireUser(request: Request, roles?: readonly Role[]): Promise<Actor> {
  const token = extractToken(request);
  if (!token) throw unauthorized();
  let userId: string | null;
  try {
    userId = await redis.get(sessionRedisKey(token));
  } catch {
    throw new AppError(503, "SESSION_STORE_UNAVAILABLE", "Layanan sesi sedang tidak tersedia. Coba lagi sebentar.");
  }
  if (!userId) throw unauthorized();
  const [row] = await sql<
    { id: string; site_id: string; name: string; email: string; role: Role; is_active: boolean }[]
  >`select id, site_id, name, email, role, is_active from users where id = ${userId} limit 1`;
  if (!row || !row.is_active) {
    await redis.del(sessionRedisKey(token)).catch(() => {});
    throw unauthorized("Akun tidak aktif atau sesi sudah berakhir.");
  }
  if (roles && !roles.includes(row.role)) throw forbidden();
  return { id: row.id, siteId: row.site_id, name: row.name, email: row.email, role: row.role };
}

export async function revokeUserSessions(userId: string): Promise<void> {
  const setKey = redisKey("usess", userId);
  try {
    const members = await redis.smembers(setKey);
    if (members.length > 0) {
      await redis.del(...members.map((hash) => redisKey("sess", hash)));
    }
    await redis.del(setKey);
  } catch {
    // Sesi juga diperiksa ulang ke database pada setiap permintaan (is_active).
  }
}

/** Cabut semua sesi pengguna kecuali token yang sedang dipakai (mis. setelah ganti kata sandi). */
export async function revokeOtherUserSessions(userId: string, currentToken: string | null): Promise<void> {
  const setKey = redisKey("usess", userId);
  const keepHash = currentToken ? sha256Hex(currentToken) : null;
  try {
    const members = await redis.smembers(setKey);
    const targets = members.filter((hash) => hash !== keepHash);
    if (targets.length > 0) {
      await redis.del(...targets.map((hash) => redisKey("sess", hash)));
      await redis.srem(setKey, ...targets);
    }
    if (!keepHash) await redis.del(setKey);
  } catch {
    // Lihat catatan pada revokeUserSessions.
  }
}
