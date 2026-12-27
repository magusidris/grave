import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createAdminSql } from "./client";
import { env } from "../env";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "migrations");

export async function runMigrations(url = env.migrateUrl): Promise<string[]> {
  if (!url) throw new Error("DATABASE_MIGRATE_URL wajib diisi untuk migrasi.");
  const admin = createAdminSql(url);
  const applied: string[] = [];
  try {
    await admin`
      create table if not exists schema_migrations (
        name text primary key,
        applied_at timestamptz not null default now()
      )
    `;
    const files = (await readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith(".sql")).sort();
    const existing = await admin<{ name: string }[]>`select name from schema_migrations`;
    const done = new Set(existing.map((row) => row.name));
    for (const file of files) {
      if (done.has(file)) continue;
      const content = await readFile(join(MIGRATIONS_DIR, file), "utf8");
      await admin.begin(async (tx) => {
        await tx.unsafe(content);
        await tx`insert into schema_migrations (name) values (${file})`;
      });
      applied.push(file);
    }
    await grantAppRole(admin);
  } finally {
    await admin.end({ timeout: 5 });
  }
  return applied;
}

/**
 * Beri role aplikasi (mis. pusara_app) hak akses ke objek yang dibuat role migrasi.
 * Di produksi biasanya hak akses diatur DBA; pengaturan DATABASE_APP_ROLE bersifat opsional.
 */
async function grantAppRole(admin: ReturnType<typeof createAdminSql>): Promise<void> {
  const role = env.dbAppRole.trim();
  if (!role) return;
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) {
    throw new Error("DATABASE_APP_ROLE hanya boleh berisi huruf kecil, angka, dan garis bawah.");
  }
  await admin.begin(async (tx) => {
    await tx.unsafe(`grant usage on schema public to "${role}"`);
    await tx.unsafe(`grant select, insert, update, delete on all tables in schema public to "${role}"`);
    await tx.unsafe(`grant usage, select on all sequences in schema public to "${role}"`);
    await tx.unsafe(`grant execute on all functions in schema public to "${role}"`);
    await tx.unsafe(`alter default privileges in schema public grant select, insert, update, delete on tables to "${role}"`);
    await tx.unsafe(`alter default privileges in schema public grant usage, select on sequences to "${role}"`);
  });
}

if (import.meta.main) {
  const applied = await runMigrations();
  if (applied.length === 0) {
    console.log("Database sudah mutakhir. Tidak ada migrasi baru.");
  } else {
    console.log(`Migrasi diterapkan: ${applied.join(", ")}`);
  }
  process.exit(0);
}
