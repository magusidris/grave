import { env } from "../env";
import { closeRedis } from "../redis";
import { invalidateCaches } from "../services/cache";
import { closeDb, createAdminSql } from "./client";
import { runMigrations } from "./migrate";
import { runSeed } from "./seed";

/** Hapus seluruh objek database, terapkan ulang migrasi, lalu isi data contoh. Khusus pengembangan. */
async function resetDatabase(): Promise<void> {
  if (env.isProduction) {
    throw new Error("db:reset dilarang dijalankan pada NODE_ENV=production.");
  }
  const admin = createAdminSql();
  try {
    await admin.unsafe("drop schema if exists public cascade");
    await admin.unsafe("create schema public");
  } finally {
    await admin.end({ timeout: 5 });
  }
  const applied = await runMigrations(env.migrateUrl);
  console.log(`Skema dibuat ulang. Migrasi diterapkan: ${applied.join(", ")}`);
  await runSeed();
  await invalidateCaches();
}

if (import.meta.main) {
  try {
    await resetDatabase();
  } catch (error) {
    console.error("Reset gagal:", error);
    process.exitCode = 1;
  } finally {
    await Promise.allSettled([closeDb(), closeRedis()]);
  }
  process.exit(process.exitCode ?? 0);
}
