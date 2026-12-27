import postgres, { type ISql, type TransactionSql } from "postgres";
import { env } from "../env";

/**
 * Koneksi runtime melalui PgBouncer (transaction pooling).
 * prepare:false wajib karena prepared statement tidak aman di transaction pooling.
 */
export const sql = postgres(env.databaseUrl, {
  prepare: false,
  max: env.dbPoolSize,
  idle_timeout: 20,
  connect_timeout: 10,
  onnotice: () => {},
});

/** Koneksi langsung ke PostgreSQL untuk migrate/seed/reset. */
export function createAdminSql(url = env.migrateUrl) {
  if (!url) throw new Error("DATABASE_MIGRATE_URL wajib diisi untuk migrasi/seed/reset.");
  return postgres(url, {
    max: 1,
    idle_timeout: 5,
    connect_timeout: 10,
    onnotice: () => {},
  });
}

export type Db = typeof sql;
/** Transaksi aktif dari sql.begin(); dipakai service yang menerima tx. */
export type Tx = TransactionSql;
/** Sql maupun Tx; dipakai fungsi baca yang bisa dipanggil di dalam atau luar transaksi. */
export type Queryable = ISql;

export async function pingDb(): Promise<boolean> {
  try {
    await sql`select 1`;
    return true;
  } catch {
    return false;
  }
}

export async function closeDb(): Promise<void> {
  await sql.end({ timeout: 5 });
}
