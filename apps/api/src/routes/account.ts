import { Elysia } from "elysia";
import QRCode from "qrcode";
import { sql, type Queryable, type Tx } from "../db/client";
import { env } from "../env";
import { decryptText, encryptText, hashPassword, verifyPassword } from "../lib/crypto";
import { conflict, validationError } from "../lib/errors";
import { buildOtpauthUrl, generateRecoveryCodes, generateTotpSecret, verifyTotp } from "../lib/totp";
import { asBody, Checker, has } from "../lib/validate";
import { extractToken, requireUser, revokeOtherUserSessions, type Actor, type Role } from "../middleware/auth";
import { writeAudit } from "../services/audit";
import { enforceRateLimit } from "../services/rate-limit";

const ISSUER = "Pusara";
const RECOVERY_CODE_COUNT = 8;

interface AccountUserRow {
  id: string;
  site_id: string;
  name: string;
  email: string;
  password_hash: string;
  role: Role;
  last_login_at: Date | null;
  created_at: Date;
}

interface TwoFactorRow {
  secret_encrypted: string | null;
  pending_secret_encrypted: string | null;
  enabled_at: Date | null;
  last_used_step: string | null;
}

async function readAccount(db: Queryable, userId: string) {
  const [user] = await db<AccountUserRow[]>`
    select id, site_id, name, email, password_hash, role, last_login_at, created_at
    from users where id = ${userId} limit 1`;
  if (!user) throw conflict("ACCOUNT_NOT_FOUND", "Akun tidak ditemukan.");
  const [twoFactor] = await db<TwoFactorRow[]>`
    select secret_encrypted, pending_secret_encrypted, enabled_at, last_used_step
    from user_two_factor_settings where user_id = ${userId} limit 1`;
  const [codes] = await db<{ count: number }[]>`
    select count(*)::int as count from user_recovery_codes where user_id = ${userId} and used_at is null`;
  return { user, twoFactor: twoFactor ?? null, recoveryCodesRemaining: codes?.count ?? 0 };
}

async function loadProfile(db: Queryable, userId: string) {
  const { user, twoFactor, recoveryCodesRemaining } = await readAccount(db, userId);
  return {
    profile: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      siteId: user.site_id,
      lastLoginAt: user.last_login_at,
      createdAt: user.created_at,
    },
    twoFactor: {
      enabled: Boolean(twoFactor?.enabled_at),
      enabledAt: twoFactor?.enabled_at ?? null,
      recoveryCodesRemaining,
    },
  };
}

async function checkPassword(user: AccountUserRow, password: string, field = "password"): Promise<void> {
  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) throw validationError([{ path: field, message: "Kata sandi saat ini salah." }]);
}

async function writeAccountAudit(
  db: Queryable,
  actor: Actor,
  action: string,
  summary: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await writeAudit(db, {
    siteId: actor.siteId,
    actorId: actor.id,
    actorName: actor.name,
    action,
    entityType: "account",
    entityId: actor.id,
    summary,
    metadata,
  });
}

async function replaceRecoveryCodes(tx: Tx, userId: string): Promise<string[]> {
  const codes = generateRecoveryCodes(RECOVERY_CODE_COUNT);
  await tx`delete from user_recovery_codes where user_id = ${userId}`;
  for (const code of codes) {
    await tx`
      insert into user_recovery_codes (user_id, code_encrypted)
      values (${userId}, ${encryptText(code, env.twoFactorKey)})`;
  }
  return codes;
}

export const accountRoutes = new Elysia({ tags: ["account"] })
  .get("/auth/profile", async ({ request }) => {
    const actor = await requireUser(request);
    return loadProfile(sql, actor.id);
  })
  .patch("/auth/profile", async ({ request, body }) => {
    const actor = await requireUser(request);
    const data = asBody(body);
    const c = new Checker();
    const name = has(data, "name") ? c.string(data, "name", "Nama", { required: true, min: 2, max: 120 }) : undefined;
    const email = has(data, "email") ? c.email(data, "email", "Email", { required: true }) : undefined;
    if (!has(data, "name") && !has(data, "email")) {
      c.add("name", "Tidak ada perubahan yang dikirim.");
    }
    c.assumeOk();

    await sql.begin(async (tx) => {
      const { user } = await readAccount(tx, actor.id);
      if (email && email !== user.email) {
        const [dup] = await tx<{ id: string }[]>`
          select id from users where lower(email) = lower(${email}) and id <> ${actor.id} limit 1`;
        if (dup) throw conflict("EMAIL_TAKEN", "Email sudah dipakai akun lain.");
      }
      await tx`
        update users set
          name = ${name ?? user.name},
          email = ${email ?? user.email},
          updated_at = now()
        where id = ${actor.id}`;
      const changed: string[] = [];
      if (name !== undefined && name !== user.name) changed.push("nama");
      if (email !== undefined && email !== user.email) changed.push("email");
      await writeAccountAudit(
        tx,
        actor,
        "account.profile_updated",
        `Profil akun ${actor.email} diperbarui${changed.length ? `: ${changed.join(", ")}` : ""}.`,
        { changes: changed },
      );
    });

    return loadProfile(sql, actor.id);
  })
  .post("/auth/password", async ({ request, body }) => {
    const actor = await requireUser(request);
    const data = asBody(body);
    const c = new Checker();
    const currentPassword = c.string(data, "currentPassword", "Kata sandi saat ini", { required: true, max: 200 });
    const newPassword = c.string(data, "newPassword", "Kata sandi baru", { required: true, min: 8, max: 200 });
    const confirmPassword = c.string(data, "confirmPassword", "Konfirmasi kata sandi baru", { required: true, max: 200 });
    if (newPassword && confirmPassword && newPassword !== confirmPassword) {
      c.add("confirmPassword", "Konfirmasi kata sandi baru tidak cocok.", "tidak cocok");
    }
    if (currentPassword && newPassword && currentPassword === newPassword) {
      c.add("newPassword", "Kata sandi baru harus berbeda dari kata sandi saat ini.", "sama");
    }
    c.assumeOk();
    await enforceRateLimit("password-change", actor.id, 10, 15 * 60);

    const { user } = await readAccount(sql, actor.id);
    await checkPassword(user, currentPassword!, "currentPassword");
    const passwordHash = await hashPassword(newPassword!);

    await sql.begin(async (tx) => {
      await tx`update users set password_hash = ${passwordHash}, updated_at = now() where id = ${actor.id}`;
      await writeAccountAudit(tx, actor, "account.password_changed", `Kata sandi akun ${user.email} diganti.`);
    });
    await revokeOtherUserSessions(actor.id, extractToken(request));
    return { ok: true };
  })
  .post("/auth/2fa/setup", async ({ request, body }) => {
    const actor = await requireUser(request);
    const data = asBody(body);
    const c = new Checker();
    const password = c.string(data, "password", "Kata sandi", { required: true, max: 200 });
    c.assumeOk();
    await enforceRateLimit("2fa-setup", actor.id, 10, 15 * 60);

    const { user, twoFactor } = await readAccount(sql, actor.id);
    await checkPassword(user, password!);
    if (twoFactor?.enabled_at) {
      throw conflict("TWO_FACTOR_ALREADY_ENABLED", "Two-factor authentication sudah aktif. Nonaktifkan terlebih dahulu untuk mengatur ulang.");
    }

    const secret = generateTotpSecret();
    const otpauthUrl = buildOtpauthUrl(secret, user.email, ISSUER);
    const qrSvg = await QRCode.toString(otpauthUrl, { type: "svg", margin: 1, width: 240, errorCorrectionLevel: "M" });
    await sql`
      insert into user_two_factor_settings (user_id, pending_secret_encrypted)
      values (${actor.id}, ${encryptText(secret, env.twoFactorKey)})
      on conflict (user_id) do update set
        pending_secret_encrypted = excluded.pending_secret_encrypted,
        updated_at = now()`;
    await writeAccountAudit(sql, actor, "account.2fa_setup", `Pengaturan 2FA dimulai untuk ${user.email}.`);

    return { secret, otpauthUrl, qrSvg, issuer: ISSUER, account: user.email };
  })
  .post("/auth/2fa/enable", async ({ request, body }) => {
    const actor = await requireUser(request);
    const data = asBody(body);
    const c = new Checker();
    const code = c.string(data, "code", "Kode verifikasi", {
      required: true,
      pattern: /^\d{6}$/,
      patternMessage: "Kode verifikasi harus 6 digit angka.",
    });
    c.assumeOk();
    await enforceRateLimit("2fa-enable", actor.id, 10, 15 * 60);

    const { user, twoFactor } = await readAccount(sql, actor.id);
    if (twoFactor?.enabled_at) {
      throw conflict("TWO_FACTOR_ALREADY_ENABLED", "Two-factor authentication sudah aktif.");
    }
    if (!twoFactor?.pending_secret_encrypted) {
      throw conflict("TWO_FACTOR_SETUP_REQUIRED", "Mulai pengaturan 2FA terlebih dahulu sebelum memasukkan kode.");
    }
    const secret = decryptText(twoFactor.pending_secret_encrypted, env.twoFactorKey);
    const step = verifyTotp(secret, code!);
    if (step === null) {
      throw validationError([
        { path: "code", message: "Kode verifikasi tidak cocok. Periksa jam perangkat lalu coba lagi." },
      ]);
    }

    const result = await sql.begin(async (tx) => {
      const [updated] = await tx<{ enabled_at: Date }[]>`
        update user_two_factor_settings
        set secret_encrypted = ${twoFactor.pending_secret_encrypted},
            pending_secret_encrypted = null,
            enabled_at = now(),
            last_used_step = ${step},
            updated_at = now()
        where user_id = ${actor.id}
        returning enabled_at`;
      const recoveryCodes = await replaceRecoveryCodes(tx, actor.id);
      await writeAccountAudit(tx, actor, "account.2fa_enabled", `Two-factor authentication diaktifkan untuk ${user.email}.`, {
        recoveryCodes: recoveryCodes.length,
      });
      return { enabledAt: updated.enabled_at, recoveryCodes };
    });

    return { enabled: true, enabledAt: result.enabledAt, recoveryCodes: result.recoveryCodes };
  })
  .get("/auth/2fa/recovery-codes", async ({ request }) => {
    const actor = await requireUser(request);
    const { twoFactor } = await readAccount(sql, actor.id);
    if (!twoFactor?.enabled_at) {
      throw conflict("TWO_FACTOR_NOT_ENABLED", "Two-factor authentication belum aktif.");
    }
    const rows = await sql<{ code_encrypted: string }[]>`
      select code_encrypted from user_recovery_codes
      where user_id = ${actor.id} and used_at is null order by id`;
    const codes = rows.map((row) => decryptText(row.code_encrypted, env.twoFactorKey));
    return { codes, remaining: codes.length };
  })
  .post("/auth/2fa/recovery-codes/regenerate", async ({ request, body }) => {
    const actor = await requireUser(request);
    const data = asBody(body);
    const c = new Checker();
    const password = c.string(data, "password", "Kata sandi", { required: true, max: 200 });
    c.assumeOk();
    await enforceRateLimit("2fa-recovery", actor.id, 10, 15 * 60);

    const { user, twoFactor } = await readAccount(sql, actor.id);
    await checkPassword(user, password!);
    if (!twoFactor?.enabled_at) {
      throw conflict("TWO_FACTOR_NOT_ENABLED", "Two-factor authentication belum aktif.");
    }
    const recoveryCodes = await sql.begin(async (tx) => {
      const codes = await replaceRecoveryCodes(tx, actor.id);
      await writeAccountAudit(tx, actor, "account.recovery_codes_regenerated", `Recovery codes 2FA dibuat ulang untuk ${user.email}.`, {
        recoveryCodes: codes.length,
      });
      return codes;
    });
    return { recoveryCodes };
  })
  .post("/auth/2fa/disable", async ({ request, body }) => {
    const actor = await requireUser(request);
    const data = asBody(body);
    const c = new Checker();
    const password = c.string(data, "password", "Kata sandi", { required: true, max: 200 });
    c.assumeOk();
    await enforceRateLimit("2fa-disable", actor.id, 10, 15 * 60);

    const { user, twoFactor } = await readAccount(sql, actor.id);
    await checkPassword(user, password!);
    if (!twoFactor?.enabled_at) return { enabled: false };

    await sql.begin(async (tx) => {
      await tx`delete from user_recovery_codes where user_id = ${actor.id}`;
      await tx`delete from user_two_factor_settings where user_id = ${actor.id}`;
      await writeAccountAudit(tx, actor, "account.2fa_disabled", `Two-factor authentication dinonaktifkan untuk ${user.email}.`);
    });
    return { enabled: false };
  });
