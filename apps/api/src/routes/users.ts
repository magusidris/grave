import { Elysia } from "elysia";
import { sql, type Tx } from "../db/client";
import { hashPassword } from "../lib/crypto";
import { assertUuidParam, isUniqueViolation } from "../lib/db-utils";
import { conflict, forbidden, notFound } from "../lib/errors";
import { asBody, Checker, has } from "../lib/validate";
import { ADMIN_ROLES, ALL_ROLES, requireUser, revokeUserSessions, type Actor, type Role } from "../middleware/auth";
import { writeAudit } from "../services/audit";

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  is_active: boolean;
  last_login_at: Date | null;
  created_at: Date;
}

function mapUser(row: UserRow) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    isActive: row.is_active,
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
  };
}

async function audit(tx: Tx, actor: Actor, action: string, target: UserRow, summary: string, metadata: Record<string, unknown> = {}) {
  await writeAudit(tx, {
    siteId: actor.siteId,
    actorId: actor.id,
    actorName: actor.name,
    action,
    entityType: "user",
    entityId: target.id,
    summary,
    metadata: { email: target.email, ...metadata },
  });
}

export const userRoutes = new Elysia({ tags: ["users"] })
  .get("/users", async ({ request }) => {
    const actor = await requireUser(request, ADMIN_ROLES);
    const rows = await sql<UserRow[]>`
      select id, name, email, role, is_active, last_login_at, created_at
      from users where site_id = ${actor.siteId}
      order by case role when 'developer' then 0 when 'owner' then 1 when 'manager' then 2 else 3 end, name`;
    return { items: rows.map(mapUser) };
  })
  .post("/users", async ({ request, body, set }) => {
    const actor = await requireUser(request, ADMIN_ROLES);
    const data = asBody(body);
    const c = new Checker();
    const name = c.string(data, "name", "Nama", { required: true, min: 2, max: 120 });
    const email = c.email(data, "email", "Email", { required: true });
    const password = c.string(data, "password", "Kata sandi", { required: true, min: 8, max: 200 });
    const role = c.enum(data, "role", "Peran", ALL_ROLES, { required: true });
    c.assumeOk();

    if (actor.role === "owner" && (role === "owner" || role === "developer")) {
      throw forbidden("Hanya developer yang dapat membuat akun owner atau developer.");
    }
    const passwordHash = await hashPassword(password!);
    const created = await sql.begin(async (tx) => {
      const [dup] = await tx<{ id: string }[]>`select id from users where lower(email) = lower(${email!}) limit 1`;
      if (dup) throw conflict("EMAIL_TAKEN", "Email sudah dipakai akun lain.");
      let row: UserRow;
      try {
        const [inserted] = await tx<UserRow[]>`
          insert into users (site_id, name, email, password_hash, role, is_active)
          values (${actor.siteId}, ${name!}, ${email!}, ${passwordHash}, ${role!}, true)
          returning id, name, email, role, is_active, last_login_at, created_at`;
        row = inserted;
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict("EMAIL_TAKEN", "Email sudah dipakai akun lain.");
        throw error;
      }
      await audit(tx, actor, "user.created", row, `Pengguna ${row.name} (${row.email}) dibuat dengan peran ${row.role}.`, { role: row.role });
      return mapUser(row);
    });
    set.status = 201;
    return created;
  })
  .patch("/users/:id", async ({ request, params, body }) => {
    const actor = await requireUser(request, ADMIN_ROLES);
    const id = assertUuidParam(params.id, "Pengguna");
    const data = asBody(body);
    const c = new Checker();
    const name = has(data, "name") ? c.string(data, "name", "Nama", { required: true, min: 2, max: 120 }) : undefined;
    const role = has(data, "role") ? c.enum(data, "role", "Peran", ALL_ROLES, { required: true }) : undefined;
    const isActive = has(data, "isActive") ? c.bool(data, "isActive", "Status aktif", { required: true }) : undefined;
    const password = has(data, "password") ? c.string(data, "password", "Kata sandi baru", { required: true, min: 8, max: 200 }) : undefined;
    if (!has(data, "name") && !has(data, "role") && !has(data, "isActive") && !has(data, "password")) {
      c.add("name", "Tidak ada perubahan yang dikirim.");
    }
    c.assumeOk();

    const passwordHash = password ? await hashPassword(password) : null;
    let revokeSessions = false;

    const updated = await sql.begin(async (tx) => {
      const [target] = await tx<UserRow[]>`
        select id, name, email, role, is_active, last_login_at, created_at
        from users where id = ${id} and site_id = ${actor.siteId} for update`;
      if (!target) throw notFound("Pengguna tidak ditemukan.");

      if ((target.role === "owner" || target.role === "developer") && actor.role !== "developer") {
        throw forbidden("Hanya developer yang dapat mengubah akun owner atau developer.");
      }
      if (actor.role === "owner" && role && (role === "owner" || role === "developer")) {
        throw forbidden("Hanya developer yang dapat memberikan peran owner atau developer.");
      }

      const roleChanging = role !== undefined && role !== target.role;
      const deactivating = isActive === false && target.is_active;
      if ((roleChanging || deactivating) && target.id === actor.id) {
        throw conflict("CANNOT_MODIFY_SELF", "Anda tidak dapat menurunkan peran atau menonaktifkan akun sendiri.");
      }
      if (target.role === "developer" && (roleChanging || deactivating)) {
        const [others] = await tx<{ count: number }[]>`
          select count(*)::int as count from users
          where site_id = ${actor.siteId} and role = 'developer' and is_active = true and id <> ${target.id}`;
        if (others.count === 0) {
          throw conflict("LAST_DEVELOPER", "Developer aktif terakhir tidak dapat diturunkan atau dinonaktifkan.");
        }
      }

      let row: UserRow;
      try {
        const [result] = await tx<UserRow[]>`
          update users set
            name = ${name ?? target.name},
            role = ${role ?? target.role},
            is_active = ${isActive ?? target.is_active},
            password_hash = ${passwordHash ?? sql`password_hash`}
          where id = ${id}
          returning id, name, email, role, is_active, last_login_at, created_at`;
        row = result;
      } catch (error) {
        if (isUniqueViolation(error)) throw conflict("EMAIL_TAKEN", "Email sudah dipakai akun lain.");
        throw error;
      }
      const changed: string[] = [];
      if (name !== undefined && name !== target.name) changed.push("nama");
      if (roleChanging) changed.push(`peran ${target.role} → ${row.role}`);
      if (isActive !== undefined && isActive !== target.is_active) changed.push(isActive ? "diaktifkan" : "dinonaktifkan");
      if (passwordHash) changed.push("kata sandi direset");
      await audit(
        tx,
        actor,
        "user.updated",
        row,
        `Akun ${row.name} (${row.email}) diperbarui${changed.length ? `: ${changed.join(", ")}` : ""}.`,
        { role: row.role, isActive: row.is_active, passwordReset: Boolean(passwordHash), changes: changed },
      );
      return row;
    });

    if (passwordHash || isActive === false) {
      revokeSessions = true;
    }
    if (revokeSessions) await revokeUserSessions(id);
    return mapUser(updated);
  });
