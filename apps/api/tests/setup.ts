// Preload test: harus menetapkan env SEBELUM modul aplikasi (env.ts) diimpor.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://pusara_app:pusara_app@127.0.0.1:6432/pusara_test?prepare=false";
process.env.DATABASE_MIGRATE_URL =
  process.env.TEST_DATABASE_MIGRATE_URL ?? "postgresql://pusara_owner@127.0.0.1:55432/pusara_test";
process.env.REDIS_KEY_PREFIX = "psr_test:";
process.env.RATE_LIMIT_DISABLED = "true";
process.env.DEFAULT_SITE_CODE = "TPS";
process.env.DATABASE_APP_ROLE = "pusara_app";
process.env.DB_POOL_SIZE = "4";
process.env.SWEEP_INTERVAL_MINUTES = "1";
process.env.TWO_FACTOR_KEY = "pusara-test-two-factor-key-0123456789";
