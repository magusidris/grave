import { env, redisKey } from "../env";
import { AppError, tooManyRequests } from "../lib/errors";
import { sha256Hex } from "../lib/crypto";
import { redis } from "../redis";

/** Batas global longgar (circuit breaker) agar pemakaian normal tidak pernah 429. */
export const GLOBAL_RATE_LIMIT = { limit: 20_000, windowSeconds: 60 } as const;
/** Batas per jaringan /24 (atau /64 IPv6) untuk menahan satu sumber tanpa menghukum NAT pengguna lain. */
export const NETWORK_RATE_LIMIT = { limit: 3_000, windowSeconds: 60 } as const;
/** Login per IP: 10/menit dengan burst 5/10 detik. */
export const LOGIN_IP_LIMIT = { limit: 10, windowSeconds: 60 } as const;
export const LOGIN_IP_BURST_LIMIT = { limit: 5, windowSeconds: 10 } as const;
/** Verifikasi 2FA per challenge: 10 percobaan / 10 menit. */
export const TWO_FACTOR_VERIFY_LIMIT = { limit: 10, windowSeconds: 10 * 60 } as const;

/** Proteksi brute force per akun (independen dari IP): 10 kegagalan / 15 menit. */
export const ACCOUNT_FAILURE_LIMIT = 10;
export const ACCOUNT_FAILURE_WINDOW_SECONDS = 15 * 60;
/** Durasi lock bertingkat: 15 menit, 1 jam, lalu 24 jam untuk pengulangan berikutnya. */
export const ACCOUNT_LOCK_SECONDS = [15 * 60, 60 * 60, 24 * 60 * 60] as const;
const ACCOUNT_LEVEL_TTL_SECONDS = 7 * 24 * 60 * 60;

function normalizeIdentity(identity: string): string {
  return identity.trim().toLowerCase();
}

function accountHash(identity: string): string {
  return sha256Hex(normalizeIdentity(identity)).slice(0, 32);
}

export function accountFailureKey(identity: string): string {
  return redisKey("login-fail", accountHash(identity));
}

export function accountLockKey(identity: string): string {
  return redisKey("login-lock", accountHash(identity));
}

export function accountLevelKey(identity: string): string {
  return redisKey("login-lock-level", accountHash(identity));
}

/** Identitas jaringan /24 untuk IPv4 atau /64 untuk IPv6; nilai lain dikembalikan apa adanya. */
export function networkIdentity(ip: string): string {
  const value = ip.trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) {
    return `${value.split(".").slice(0, 3).join(".")}.0/24`;
  }
  const mapped = value.startsWith("::ffff:") ? value.slice(7) : value;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(mapped)) {
    return `${mapped.split(".").slice(0, 3).join(".")}.0/24`;
  }
  if (value.includes(":")) {
    const [head, tail] = value.split("::");
    const headParts = head ? head.split(":") : [];
    const tailParts = tail !== undefined && tail ? tail.split(":") : [];
    const zeros = tail !== undefined ? Math.max(0, 8 - headParts.length - tailParts.length) : 0;
    const full = [...headParts, ...Array<string>(zeros).fill("0"), ...tailParts]
      .slice(0, 4)
      .map((part) => part.replace(/^0+/, "") || "0");
    if (full.length === 4) return `${full.join(":")}::/64`;
  }
  return value || "unknown";
}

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

/** Sisa durasi lock akun dalam detik; 0 berarti tidak terkunci. Fail-open bila Redis tidak tersedia. */
export async function accountLockRemaining(identity: string): Promise<number> {
  try {
    const ttl = await redis.ttl(accountLockKey(identity));
    return ttl > 0 ? ttl : 0;
  } catch {
    return 0;
  }
}

/**
 * Catat satu kegagalan autentikasi untuk akun. Setelah 10 kegagalan dalam 15 menit,
 * akun dikunci 15 menit; pengulangan setelah lock berakhir menaikkan durasi ke 1 jam lalu 24 jam.
 */
export async function recordAccountFailure(
  identity: string,
): Promise<{ locked: boolean; retryAfterSeconds: number }> {
  try {
    const failKey = accountFailureKey(identity);
    const count = await redis.incr(failKey);
    if (count === 1) await redis.expire(failKey, ACCOUNT_FAILURE_WINDOW_SECONDS + 5);
    if (count < ACCOUNT_FAILURE_LIMIT) return { locked: false, retryAfterSeconds: 0 };

    const levelKey = accountLevelKey(identity);
    const level = await redis.incr(levelKey);
    if (level === 1) await redis.expire(levelKey, ACCOUNT_LEVEL_TTL_SECONDS);
    const lockSeconds = ACCOUNT_LOCK_SECONDS[Math.min(level, ACCOUNT_LOCK_SECONDS.length) - 1];
    await redis.set(accountLockKey(identity), String(level), "EX", lockSeconds);
    await redis.del(failKey);
    return { locked: true, retryAfterSeconds: lockSeconds };
  } catch {
    // Fail-open: Redis down tidak boleh membuat login menggantung; penyimpanan sesi tetap fail-closed.
    return { locked: false, retryAfterSeconds: 0 };
  }
}

/** Reset penghitung kegagalan dan tingkat lock setelah autentikasi berhasil. */
export async function clearAccountFailures(identity: string): Promise<void> {
  try {
    await redis.del(accountFailureKey(identity), accountLockKey(identity), accountLevelKey(identity));
  } catch {
    // abaikan; lock dan penghitung akan kedaluwarsa sendiri
  }
}
