const nodeEnv = process.env.NODE_ENV ?? "development";
const isProduction = nodeEnv === "production";

const databaseUrl = process.env.DATABASE_URL ?? "";
const migrateUrl = process.env.DATABASE_MIGRATE_URL ?? "";
const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
const rateLimitDisabled = process.env.RATE_LIMIT_DISABLED === "true";

if (!databaseUrl) {
  throw new Error("DATABASE_URL wajib diisi. Salin apps/api/.env.example menjadi apps/api/.env.");
}

if (isProduction) {
  if (!/[?&]prepare=false(&|$)/.test(databaseUrl)) {
    throw new Error("DATABASE_URL produksi wajib memuat prepare=false untuk PgBouncer transaction pooling.");
  }
  if (rateLimitDisabled) throw new Error("RATE_LIMIT_DISABLED=true dilarang di produksi.");
  if ((process.env.TWO_FACTOR_KEY ?? "").length < 32) {
    throw new Error("TWO_FACTOR_KEY produksi wajib diisi minimal 32 karakter untuk enkripsi secret 2FA.");
  }
}

function parseOrigins(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export const env = {
  nodeEnv,
  isProduction,
  port: Number(process.env.PORT ?? 4788),
  databaseUrl,
  /** Hanya diisi pada proses migrate/seed/reset (koneksi owner langsung); runtime API/worker tidak memerlukannya. */
  migrateUrl,
  redisUrl,
  redisKeyPrefix: process.env.REDIS_KEY_PREFIX ?? "psr:",
  sessionCookieName: process.env.SESSION_COOKIE_NAME ?? "psr_session",
  corsOrigins: parseOrigins(process.env.CORS_ORIGINS),
  defaultSiteCode: process.env.DEFAULT_SITE_CODE ?? "TPS",
  appTimezone: process.env.APP_TIMEZONE ?? "Asia/Makassar",
  rateLimitDisabled,
  dbPoolSize: Number(process.env.DB_POOL_SIZE ?? 8),
  /** Role runtime yang diberi hak akses setelah migrasi (opsional; mis. pusara_app di lingkungan lokal). */
  dbAppRole: process.env.DATABASE_APP_ROLE ?? "",
  queueName: process.env.QUEUE_NAME ?? "pusara-billing",
  twoFactorKey: process.env.TWO_FACTOR_KEY || "pusara-local-two-factor-key-do-not-use-in-production",
  serviceName: "pusara-api",
  version: "1.0.0",
} as const;

export const redisKey = (...parts: string[]) => env.redisKeyPrefix + parts.join(":");
