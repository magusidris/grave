import { Elysia } from "elysia";
import { env, redisKey } from "../env";
import { sql } from "../db/client";
import { decryptText, randomToken, sha256Hex, verifyPassword } from "../lib/crypto";
import { AppError, tooManyRequests } from "../lib/errors";
import { recoveryCodeMatches, verifyTotp } from "../lib/totp";
import { asBody, Checker } from "../lib/validate";
import { extractToken, requestIp, requireUser, sessionRedisKey, type Role } from "../middleware/auth";
import { redis } from "../redis";
import { writeAudit } from "../services/audit";
import {
  accountLockRemaining,
  clearAccountFailures,
  enforceRateLimit,
  LOGIN_IP_BURST_LIMIT,
  LOGIN_IP_LIMIT,
  recordAccountFailure,
  TWO_FACTOR_VERIFY_LIMIT,
} from "../services/rate-limit";
import {
  issueSession,
  revokeSessionToken,
  SESSION_TTL_SECONDS,
  sessionCookieHeader,
  sessionPayload,
} from "../services/session";
import { getActiveSite } from "../services/site";

const INVALID_CREDENTIALS = "Email atau kata sandi salah.";
const TOO_MANY_LOGIN_ATTEMPTS = "Terlalu banyak percobaan masuk. Coba lagi beberapa saat lagi.";
const CHALLENGE_TTL_SECONDS = 5 * 60;
const CHALLENGE_EXPIRED = "Sesi verifikasi sudah berakhir. Silakan masuk ulang.";

interface LoginUserRow {
  id: string;
  site_id: string;
  name: string;
  email: string;
  password_hash: string;
  role: Role;
  is_active: boolean;
}

export const authRoutes = new Elysia({ tags: ["auth"] })
  .post("/auth/login", async ({ body, request, set, server }) => {
    const checker = new Checker();
    const data = asBody(body);
    const email = checker.string(data, "email", "Email", { required: true, max: 190 });
    const password = checker.string(data, "password", "Kata sandi", { required: true, max: 200 });
    checker.assumeOk();
    const normalizedEmail = email!.toLowerCase();
    const ip = requestIp(request, server as never);
    await enforceRateLimit("login-ip-burst", ip, LOGIN_IP_BURST_LIMIT.limit, LOGIN_IP_BURST_LIMIT.windowSeconds);
    await enforceRateLimit("login-ip", ip, LOGIN_IP_LIMIT.limit, LOGIN_IP_LIMIT.windowSeconds);

    // Lock per akun independen dari IP: berlaku juga untuk email yang tidak terdaftar agar tidak membocorkan keberadaan akun.
    const lockRemaining = await accountLockRemaining(normalizedEmail);
    if (lockRemaining > 0) throw tooManyRequests(TOO_MANY_LOGIN_ATTEMPTS, lockRemaining);

    const [user] = await sql<LoginUserRow[]>`
      select id, site_id, name, email, password_hash, role, is_active
      from users where lower(email) = ${normalizedEmail} limit 1`;

    const passwordOk = user ? await verifyPassword(password!, user.password_hash) : false;
    if (!user || !passwordOk || !user.is_active) {
      await recordAccountFailure(normalizedEmail);
      if (user) {
        await writeAudit(sql, {
          siteId: user.site_id,
          actorId: user.is_active ? user.id : null,
          actorName: user.name,
          action: "auth.login_failed",
          entityType: "auth",
          entityId: user.id,
          summary: `Percobaan masuk gagal untuk ${normalizedEmail}.`,
          metadata: { reason: passwordOk ? "inactive" : "wrong_password" },
        }).catch(() => {});
      }
      set.status = 401;
      return { code: "INVALID_CREDENTIALS", message: INVALID_CREDENTIALS };
    }

    const [twoFactor] = await sql<{ enabled_at: Date | null; secret_encrypted: string | null }[]>`
      select enabled_at, secret_encrypted from user_two_factor_settings where user_id = ${user.id} limit 1`;
    if (twoFactor?.enabled_at && twoFactor.secret_encrypted) {
      const challengeToken = randomToken(24);
      const expiresAt = new Date(Date.now() + CHALLENGE_TTL_SECONDS * 1000);
      try {
        await redis.set(redisKey("2fa", sha256Hex(challengeToken)), user.id, "EX", CHALLENGE_TTL_SECONDS);
      } catch {
        set.status = 503;
        return { code: "SESSION_STORE_UNAVAILABLE", message: "Layanan sesi sedang tidak tersedia. Coba lagi sebentar." };
      }
      set.status = 200;
      return { twoFactorRequired: true, challengeToken, expiresAt: expiresAt.toISOString() };
    }

    await clearAccountFailures(normalizedEmail);
    let session;
    try {
      session = await issueSession(user);
    } catch {
      set.status = 503;
      return { code: "SESSION_STORE_UNAVAILABLE", message: "Layanan sesi sedang tidak tersedia. Coba lagi sebentar." };
    }
    await sql`update users set last_login_at = now() where id = ${user.id}`;
    await writeAudit(sql, {
      siteId: user.site_id,
      actorId: user.id,
      actorName: user.name,
      action: "auth.login",
      entityType: "auth",
      entityId: user.id,
      summary: `${user.name} masuk ke workspace.`,
      metadata: { role: user.role, method: "password" },
    });
    set.headers["set-cookie"] = sessionCookieHeader(session.token, SESSION_TTL_SECONDS);
    set.status = 200;
    return {
      user: sessionPayload(user),
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
    };
  })
  .post("/auth/2fa/verify", async ({ body, request, set, server }) => {
    const checker = new Checker();
    const data = asBody(body);
    const challengeToken = checker.string(data, "challengeToken", "Token verifikasi", { required: true, max: 200 });
    const code = checker.string(data, "code", "Kode verifikasi", { required: true, max: 40 });
    checker.assumeOk();
    const ip = requestIp(request, server as never);
    await enforceRateLimit(
      "2fa-verify",
      sha256Hex(challengeToken!),
      TWO_FACTOR_VERIFY_LIMIT.limit,
      TWO_FACTOR_VERIFY_LIMIT.windowSeconds,
    );

    const challengeKey = redisKey("2fa", sha256Hex(challengeToken!));
    let userId: string | null;
    try {
      userId = await redis.get(challengeKey);
    } catch {
      set.status = 503;
      return { code: "SESSION_STORE_UNAVAILABLE", message: "Layanan sesi sedang tidak tersedia. Coba lagi sebentar." };
    }
    if (!userId) throw new AppError(401, "TWO_FACTOR_CHALLENGE_EXPIRED", CHALLENGE_EXPIRED);

    const [user] = await sql<LoginUserRow[]>`
      select id, site_id, name, email, password_hash, role, is_active
      from users where id = ${userId} limit 1`;
    if (!user || !user.is_active) {
      await redis.del(challengeKey).catch(() => {});
      throw new AppError(401, "TWO_FACTOR_CHALLENGE_EXPIRED", CHALLENGE_EXPIRED);
    }

    const lockRemaining = await accountLockRemaining(user.email);
    if (lockRemaining > 0) throw tooManyRequests(TOO_MANY_LOGIN_ATTEMPTS, lockRemaining);

    const [setting] = await sql<{ secret_encrypted: string | null; enabled_at: Date | null; last_used_step: string | null }[]>`
      select secret_encrypted, enabled_at, last_used_step from user_two_factor_settings where user_id = ${user.id} limit 1`;
    if (!setting?.enabled_at || !setting.secret_encrypted) {
      await redis.del(challengeKey).catch(() => {});
      throw new AppError(401, "TWO_FACTOR_CHALLENGE_EXPIRED", CHALLENGE_EXPIRED);
    }

    const secret = decryptText(setting.secret_encrypted, env.twoFactorKey);
    const lastUsedStep = setting.last_used_step === null ? null : Number(setting.last_used_step);
    const matchedStep = verifyTotp(secret, code!, { lastUsedStep });
    let method: "totp" | "recovery_code" | null = matchedStep !== null ? "totp" : null;

    if (!method) {
      const rows = await sql<{ id: string; code_encrypted: string }[]>`
        select id, code_encrypted from user_recovery_codes
        where user_id = ${user.id} and used_at is null order by id`;
      for (const row of rows) {
        if (!recoveryCodeMatches(code!, decryptText(row.code_encrypted, env.twoFactorKey))) continue;
        const [claimed] = await sql<{ id: string }[]>`
          update user_recovery_codes set used_at = now()
          where id = ${row.id} and used_at is null returning id`;
        if (claimed) {
          method = "recovery_code";
          break;
        }
      }
    }

    if (!method) {
      await recordAccountFailure(user.email);
      await writeAudit(sql, {
        siteId: user.site_id,
        actorId: user.id,
        actorName: user.name,
        action: "auth.2fa_failed",
        entityType: "auth",
        entityId: user.id,
        summary: `Verifikasi 2FA gagal untuk ${user.email}.`,
        metadata: { ip },
      }).catch(() => {});
      throw new AppError(401, "INVALID_TWO_FACTOR_CODE", "Kode verifikasi salah atau sudah kedaluwarsa.");
    }

    if (method === "totp" && matchedStep !== null) {
      await sql`
        update user_two_factor_settings
        set last_used_step = ${matchedStep}, updated_at = now()
        where user_id = ${user.id} and (last_used_step is null or last_used_step < ${matchedStep})`;
    }
    await redis.del(challengeKey).catch(() => {});
    await clearAccountFailures(user.email);

    let session;
    try {
      session = await issueSession(user);
    } catch {
      set.status = 503;
      return { code: "SESSION_STORE_UNAVAILABLE", message: "Layanan sesi sedang tidak tersedia. Coba lagi sebentar." };
    }
    await sql`update users set last_login_at = now() where id = ${user.id}`;
    await writeAudit(sql, {
      siteId: user.site_id,
      actorId: user.id,
      actorName: user.name,
      action: "auth.login",
      entityType: "auth",
      entityId: user.id,
      summary: `${user.name} masuk ke workspace dengan verifikasi dua langkah.`,
      metadata: { role: user.role, method: method === "totp" ? "totp" : "recovery_code" },
    });
    set.headers["set-cookie"] = sessionCookieHeader(session.token, SESSION_TTL_SECONDS);
    set.status = 200;
    return {
      user: sessionPayload(user),
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
    };
  })
  .post("/auth/logout", async ({ request, set }) => {
    const token = extractToken(request);
    if (token) {
      const userId = await redis.get(sessionRedisKey(token)).catch(() => null);
      await revokeSessionToken(token, userId);
    }
    set.headers["set-cookie"] = sessionCookieHeader("", 0);
    return { ok: true };
  })
  .get("/auth/me", async ({ request }) => {
    const actor = await requireUser(request);
    const site = await getActiveSite(sql, actor.siteId);
    return {
      user: {
        id: actor.id,
        name: actor.name,
        email: actor.email,
        role: actor.role,
        siteId: actor.siteId,
      },
      site,
    };
  });
