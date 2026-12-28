# Pusara

Sistem manajemen taman pemakaman: peta kavling, pelanggan, pesanan penuh dan cicilan, tagihan, pembayaran dengan verifikasi berjenjang, laporan, audit log, serta pengaturan akun dengan two-factor authentication. Web admin hanya untuk staf dan diakses lewat Tailscale (`grave-admin`); API publik melayani aplikasi di `api.grave.web.id`. Tidak ada frontend untuk customer.

Arah visual mengikuti sistem desain di [`DESIGN.md`](DESIGN.md). Spesifikasi produk dan aturan bisnis lengkap ada di [`PRD-Pusara.md`](PRD-Pusara.md). Ringkasan visual arsitektur, alur bisnis, ERD, dan contoh layar ada di [`design/canvas.html`](design/canvas.html).

## Stack

| Lapisan | Teknologi |
|---|---|
| Runtime | Bun 1.4 |
| API | TypeScript strict, Elysia 1.4, postgres.js (`prepare: false`), ioredis, BullMQ |
| Database | PostgreSQL 18, UUIDv7 (`uuidv7()`), `bigint` rupiah, `timestamptz` UTC |
| Pooler | PgBouncer 1.26, transaction pooling, port 6432 |
| Cache, sesi, antrean | Redis 5+ (lokal: Laragon), BullMQ `pusara-billing` |
| Web | SvelteKit 2, Svelte 5 runes, Tailwind CSS 4, `@sveltejs/adapter-node`, Fraunces + Manrope |

Web tidak pernah terhubung langsung ke database. Browser memanggil API melalui proxy same-origin SvelteKit `/api/[...path]`; cookie sesi `psr_session` (HttpOnly, SameSite=Lax) hanya berlaku di origin web. API runtime masuk lewat PgBouncer; migrasi, seed, dan reset memakai koneksi langsung ke PostgreSQL.

## Struktur Repositori

```
grave/
  PRD-Pusara.md          spesifikasi produk R1
  DESIGN.md              sistem desain dan inventaris layar
  AGENTS.md              panduan kerja agen/kontributor
  README.md
  docker-compose.yml     contoh deployment (postgres, pgbouncer, redis, migrate, api, worker, web)
  design/canvas.html     canvas interaktif mandiri (arsitektur, alur, ERD, layar)
  apps/api/              Bun + Elysia REST API, worker, migrasi SQL, test integration
    migrations/{0001_init.sql,0002_plot_layout.sql,0003_two_factor.sql}
    Dockerfile
    src/{app,index,worker,env,redis}.ts
    src/{routes,services,lib,middleware,db,jobs}/
    tests/{api.test.ts,setup.ts}
  apps/web/              SvelteKit admin (masuk, /app, Settings, proxy /api)
    Dockerfile
    src/routes/{masuk,app,app/settings,api/[...path]}/
    src/lib/{api,format,icons,theme.svelte,toast.svelte,types}.ts
    src/lib/components/
  design/                canvas.html (mandiri, bisa dibuka lewat file://)
  infra/pgbouncer/       konfigurasi PgBouncer lokal dan contoh produksi
  infra/postgres/init/   pembuatan role pusara_app untuk Docker
  scripts/               dev-up.ps1, dev-down.ps1
  .github/workflows/     deploy.yml (verify, build GHCR, SSH deploy)
```

## Menjalankan Lokal (Windows, tanpa Docker)

### Prasyarat

- Bun 1.4 (`bun --version`)
- PostgreSQL 18 di `C:\Program Files\PostgreSQL\18\bin` (atau set `PUSARA_PG_BIN`)
- PgBouncer 1.26 Windows diekstrak ke `.local\bin\pgbouncer\pgbouncer-1.26.2-windows-x86_64\`
- Redis (mis. `F:\laragon\bin\redis\redis-x64-5.0.14.1\redis-server.exe`, atau set `PUSARA_REDIS_BIN`)

### Pertama kali

```powershell
# 1. Cluster PostgreSQL proyek (jangan memakai cluster global port 5432)
& "F:\Program Files\PostgreSQL\18\bin\initdb.exe" -D .local\pgdata -U pusara_owner --auth=trust --encoding=UTF8 --locale=C

# 2. Konfigurasi Redis proyek: salin konfigurasi bawaan Redis ke .local\redis\redis.conf (bind 127.0.0.1, port 6379)

# 3. Salin variabel lingkungan
Copy-Item apps\api\.env.example apps\api\.env
Copy-Item apps\web\.env.example apps\web\.env

# 4. Nyalakan PostgreSQL proyek, PgBouncer, Redis
.\scripts\dev-up.ps1

# 5. Buat role aplikasi dan database (sekali saja)
$psql = "F:\Program Files\PostgreSQL\18\bin\psql.exe"
& $psql -h 127.0.0.1 -p 55432 -U pusara_owner -d postgres -c "CREATE ROLE pusara_app LOGIN PASSWORD 'pusara_app';"
& $psql -h 127.0.0.1 -p 55432 -U pusara_owner -d postgres -c "CREATE DATABASE pusara OWNER pusara_owner;"
& $psql -h 127.0.0.1 -p 55432 -U pusara_owner -d postgres -c "CREATE DATABASE pusara_test OWNER pusara_owner;"

# 6. Terapkan skema dan data contoh
bun install
bun run db:migrate
bun run db:seed
```

### Sehari-hari

```powershell
.\scripts\dev-up.ps1        # PostgreSQL 55432, PgBouncer 6432, Redis 6379
bun run dev:api             # http://127.0.0.1:4788
bun run dev:worker          # sapuan billing tiap 15 menit (proses terpisah)
bun run dev:web             # http://localhost:5173
```

Setelah infrastruktur di-restart, beri waktu 2–3 detik agar koneksi Redis API pulih; `/api/health/ready` akan melaporkan `{"status":"ready","checks":{"database":true,"redis":true}}`.

Mematikan infrastruktur: `.\scripts\dev-down.ps1` (hanya cluster proyek `.local\pgdata`, PgBouncer, dan Redis port 6379).

### Akun Awal

| Peran | Email | Password | Catatan |
|---|---|---|---|
| Developer | `nuxtcraft@gmail.com` | `Tidaktau` | Akun teknis; dapat mengelola owner dan developer |
| Owner | `pemilik@pusarasejahtera.id` | `Pusara2026!` | Akun klien; mengelola lokasi, pengguna operasional, seluruh laporan |
| Manajer | `manajer@pusarasejahtera.id` | `Pusara2026!` | Operasional; pembayaran yang dicatat berstatus `pending` |
| Keuangan | `keuangan@pusarasejahtera.id` | `Pusara2026!` | Mencatat pembayaran langsung `confirmed`, konfirmasi/tolak/void, audit log |

Halaman `/masuk` menyediakan tombol isi akun demo hanya saat mode pengembangan (`showDemoAccounts`). Seed selalu mengisi data master: 4 klaster, 8 blok (masing-masing 2 baris x 10 kartu vertikal; Blok A Medium 001–020, Blok B Large 001–020), 160 kavling. Di non-produksi (atau bila `SEED_DEMO_DATA=true`) seed juga mengisi data contoh: 12 pelanggan, 15 pesanan, 4 permintaan booking, tagihan dan pembayaran dengan berbagai status (Lunas, Dipesan, Proses Pembayaran, Diblokir). Di produksi data contoh dilewati.

## Docker Compose

Contoh untuk uji lokal atau produksi kecil. Hanya layanan `web` yang dipublikasikan ke host; API, PgBouncer, Redis, dan PostgreSQL berada di network internal.

```powershell
Copy-Item .env.example .env    # ganti POSTGRES_OWNER_PASSWORD dan POSTGRES_APP_PASSWORD
docker compose up -d --build
# buka http://localhost:3000
```

Alur start: `postgres` (init membuat role `pusara_app` lewat `infra/postgres/init/01-app-role.sh`) → `migrate` (menjalankan migrasi + seed contoh, lalu selesai) → `api`, `worker`, `web`. `pgbouncer` memakai image `edoburu/pgbouncer` dengan transaction pooling.

> Compose root ini hanya contoh uji lokal; seed di dalam container ber-`NODE_ENV=production` sehingga data contoh dilewati kecuali `SEED_DEMO_DATA=true`. Produksi Pusara berjalan di server EC2 lewat GHCR + `/srv/grave` (lihat bagian Deploy di bawah). Compose ini belum dijalankan di mesin pengembangan ini (Docker tidak terpasang); konfigurasi lokal native yang sudah diuji.

## Variabel Lingkungan

`apps/api/.env` (contoh di `apps/api/.env.example`):

| Variabel | Contoh lokal | Keterangan |
|---|---|---|
| `NODE_ENV` | `development` | `production` mewajibkan `prepare=false`, `TWO_FACTOR_KEY` ≥32 karakter, dan menolak `RATE_LIMIT_DISABLED=true` |
| `PORT` | `4788` | port API |
| `DATABASE_URL` | `postgresql://pusara_app:pusara_app@127.0.0.1:6432/pusara?prepare=false` | runtime lewat PgBouncer |
| `DATABASE_MIGRATE_URL` | `postgresql://pusara_owner@127.0.0.1:55432/pusara` | hanya untuk migrasi/seed/reset (koneksi owner langsung); runtime API/worker tidak memerlukannya |
| `DATABASE_APP_ROLE` | `pusara_app` | role yang diberi grant setelah migrasi |
| `TWO_FACTOR_KEY` | string acak ≥32 karakter | enkripsi AES-256-GCM secret TOTP dan recovery codes; wajib di produksi (dev memakai fallback) |
| `REDIS_URL` | `redis://127.0.0.1:6379` | sesi, rate limit, cache, antrean |
| `SESSION_COOKIE_NAME` | `psr_session` | nama cookie sesi |
| `CORS_ORIGINS` | `http://localhost:5173` | origin yang diizinkan (produksi: `https://grave-admin.tail37d551.ts.net`) |
| `DEFAULT_SITE_CODE` / `APP_TIMEZONE` | `TPS` / `Asia/Makassar` | lokasi aktif R1 dan fallback zona waktu |
| `RATE_LIMIT_DISABLED` | `false` | hanya `true` di test |
| `SEED_DEMO_DATA` | `false` (produksi) | `true` untuk mengisi data contoh transaksi saat seed |
| `DB_POOL_SIZE` / `QUEUE_NAME` / `SWEEP_INTERVAL_MINUTES` / `REDIS_KEY_PREFIX` | `8` / `pusara-billing` / `15` / `psr:` | opsional |

`apps/web/.env`: `API_URL` (server load & proxy), `ORIGIN` (origin Tailscale adapter-node), `HOST`, `PORT`, `PROTOCOL_HEADER`, `HOST_HEADER`, `ADDRESS_HEADER`, `XFF_DEPTH`.

## Fitur

**Akses** — web admin hanya untuk staf, login `/masuk`, sesi Redis 12 jam, redirect `/` → `/app`. Tidak ada frontend customer; API `POST /api/public/booking-requests` tetap tersedia untuk formulir eksternal (kode `REQ-YYYY-NNNN`) tanpa membocorkan data pelanggan.

**Operasional** - dashboard; peta kavling per klaster/blok 2 baris x 10 kartu vertikal tanpa label baris/kolom (Blok A Medium 001-020, Blok B Large 001-020; blok A/B sejajar di layar `xl`) dengan 5 status tampilan (Tersedia, Dipesan, Proses Pembayaran, Lunas, Diblokir); tipe kavling; pelanggan dengan kontak darurat dan arsip; permintaan booking; pesanan penuh atau cicilan (DP minimal 10% dibulatkan ke atas kelipatan Rp 1.000, tenor 1–36, simulasi jadwal); pembatalan pesanan beralasan.

**Keuangan** — tagihan penuh/DP/angsuran dengan status `issued`, `partially_paid`, `paid`, `overdue`, `void`; pencatatan pembayaran (`Idempotency-Key` wajib, anti-overpayment, parsial hanya untuk angsuran, tanggal tidak boleh di masa depan); verifikasi `pending` → `confirmed`/`rejected`; void beralasan; laporan penerimaan, piutang, umur piutang, pesanan baru per klaster & tipe; ekspor CSV.

**Pengaturan** — `/app/pengaturan` untuk pengaturan situs: profil lokasi dan rekening tujuan transfer, klaster & blok, pengguna dan peran (aturan eskalasi owner/developer), data referensi, audit log.

**Settings personal** — `/app/settings` dengan `tabs`: `Profile` (nama, email), `Password` (konfirmasi password saat ini, mencabut sesi lain), `Two-Factor Auth` (TOTP 6 digit + QR + setup key + 8 recovery codes, regenerate butuh password, disable butuh password), `Appearance` (`Light`, `Dark`, `System`, disimpan di perangkat dan diterapkan sebelum render pertama). Login dengan 2FA aktif meminta verifikasi kode TOTP atau recovery code.

**Pola UI** — `sidebar toggle` di topbar dekat `breadcrumb`; kartu user di bawah sidebar membuka `user dropdown` (identitas, `Settings`, `Log out`); `page transition` fade + geser pendek 120–200ms; `hover state`, `tooltip`, `dialog` `<dialog>` dengan tombol `Close`; menghormati `prefers-reduced-motion`.

## Aturan Bisnis Inti

- Satu pesanan = satu kavling; harga tipe di-snapshot ke pesanan; partial unique index `orders_one_active_per_plot`.
- Status kavling: `available`, `reserved`, `sold`, `blocked`. Status tampilan petak di UI diturunkan dari data nyata (`displayStatus` pada `GET /plots`): Tersedia, Dipesan, Proses Pembayaran (ada payment `pending` pada order aktif), Lunas, Diblokir. Status pesanan: `booking`, `active`, `completed`, `cancelled`, `expired`.
- Pelunasan pesanan penuh atau DP mengaktifkan pesanan (`active`); pelunasan seluruh tagihan menyelesaikan pesanan (`completed`) dan menjadikan kavling `sold`.
- Mutasi keuangan memakai advisory lock idempotency (bila ada), lalu `lockOrder` → invoice `FOR UPDATE` → payment `FOR UPDATE`, kemudian menghitung ulang status invoice, jadwal angsuran, agreement, pesanan, dan kavling dalam transaksi yang sama.
- Sapuan billing (worker BullMQ, tiap 15 menit, idempoten) menandai invoice lewat jatuh tempo `overdue` dan membatalkan booking tanpa pembayaran terkonfirmasi yang melewati `expires_at` (kavling kembali `available`). Dapat dijalankan manual: `bun run job:sweep`.
- Peran di kode: `ADMIN_ROLES` = developer + owner (profil lokasi, rekening, pengguna); `OPERATIONS_ROLES` = developer + owner + manager (klaster, blok, tipe kavling, kavling, pemakaman, pelanggan, permintaan, pesanan); `FINANCE_ROLES` = developer + owner + finance (konfirmasi/tolak/void pembayaran, void invoice, audit). Manajer mencatat pembayaran sebagai `pending`. Owner tidak dapat membuat/mengubah owner atau developer; developer aktif terakhir dilindungi.
- Detail lengkap: [`PRD-Pusara.md`](PRD-Pusara.md).

## Endpoint Utama

Semua di bawah prefix `/api`. Bentuk error: `{ code, message, errors: [{ path, message }] }`; header `x-request-id` selalu dikembalikan.

| Area | Endpoint |
|---|---|
| Health | `GET /health` (liveness), `GET /health/ready` (DB via PgBouncer + Redis) |
| Auth | `POST /auth/login` (mengembalikan `twoFactorRequired` bila 2FA aktif), `POST /auth/2fa/verify`, `POST /auth/logout`, `GET /auth/me` |
| Akun | `GET/PATCH /auth/profile`, `POST /auth/password`, `POST /auth/2fa/setup`, `POST /auth/2fa/enable`, `POST /auth/2fa/disable`, `GET /auth/2fa/recovery-codes`, `POST /auth/2fa/recovery-codes/regenerate` |
| Publik | `GET /public/site`, `GET /public/plots`, `POST /public/booking-requests` |
| Dashboard & referensi | `GET /dashboard`, `GET /reference` |
| Kavling | `GET/POST /clusters`, `PATCH/DELETE /clusters/:id`, `POST /clusters/:id/blocks`, `PATCH/DELETE /blocks/:id`, `GET/POST /plot-types`, `PATCH/DELETE /plot-types/:id`, `GET /plots`, `GET/PATCH /plots/:id` (ubah tipe atau blokir/buka blokir), `POST /plots/batch`, `POST /plots/:id/burials` |
| Pelanggan | `GET/POST /customers`, `GET/PATCH/DELETE /customers/:id` (DELETE = arsipkan) |
| Permintaan | `GET /requests`, `PATCH /requests/:id` |
| Pesanan | `GET/POST /orders` (`Idempotency-Key`), `GET /orders/:id`, `POST /orders/:id/cancel` |
| Tagihan & pembayaran | `GET /invoices`, `GET /invoices/:id`, `POST /invoices/:id/void`, `POST /invoices/:id/payments` (`Idempotency-Key`), `POST /payments/:id/confirm`, `POST /payments/:id/reject`, `POST /payments/:id/void` |
| Laporan | `GET /reports/summary?from&to`, `GET /reports/export?type=invoices|payments&from&to&status` |
| Pengaturan | `GET/PUT /site`, `POST /site/banks`, `DELETE /site/banks/:id`, `GET/POST /users`, `PATCH /users/:id`, `GET /audit-logs` |

## Skrip Root

| Skrip | Fungsi |
|---|---|
| `bun run dev:api` / `dev:web` / `dev:worker` | menjalankan layanan pengembangan |
| `bun run db:migrate` / `db:seed` / `db:reset` | migrasi SQL; seed idempoten; reset = drop schema + migrasi + seed (khusus pengembangan) |
| `bun run job:sweep` | sapuan billing manual |
| `bun run typecheck` | `tsc --noEmit` API + `svelte-check` web |
| `bun run test` | test integration API (database `pusara_test` + Redis nyata) |
| `bun run build` | build API (`bun build`) dan web (`vite build`, adapter-node) |

## Deploy

Produksi berjalan di server EC2 (`108.136.93.14`) dengan pola image GHCR:

| Komponen | Nilai |
|---|---|
| CI/CD | `.github/workflows/deploy.yml`: verify (PostgreSQL 18 + Redis service, typecheck, 46 test, check + build web) → build/push GHCR `grave-api` dan `grave-web` (`linux/amd64`, tag `1.0.0`, `latest`, `<sha>`) → SSH deploy ke `/srv/grave` |
| API publik | `https://api.grave.web.id` → Caddy → `grave-api:4788` (network `edge`) |
| Web admin | `https://grave-admin.tail37d551.ts.net` → Tailscale Serve node `grave-admin` → `grave-web:3000` (tanpa blok Caddy; tidak ada DNS `grave.web.id`) |
| Worker | `grave-worker-1` (image `grave-api`, `bun run src/worker.ts`, network `db-net`) |
| Database | database `grave` owner `grave` (migrasi/seed), runtime `grave_app` via PgBouncer `:6432`; Redis logical DB 6 |
| Env | `/opt/infra/env/grave-api.env` (api + worker) dan `/opt/infra/env/grave.deploy.env` (`DATABASE_MIGRATE_URL` owner, hanya untuk migrate/seed) |

Deploy dijalankan otomatis saat push ke `main` (atau `workflow_dispatch`). Runbook lengkap ada di repo infra `docs/GRAVE-DEPLOY.md`; stack compose di `stacks/grave.yml`.

## Status Verifikasi

| Pemeriksaan | Hasil |
|---|---|
| `bun run typecheck` (tsc API + svelte-check web) | lulus: API tanpa error, web 0 error dan 68 warning (`state_referenced_locally` pada state awal dari `data`) |
| `bun run test` | 46 test lulus, 1182 `expect()` dalam 11 grup `describe` (RBAC, idempotency, overpayment, void, sapuan billing, laporan, audit, status tampilan petak derived, pengaturan akun & 2FA) |
| `bun run build` | build API (`bun build src/index.ts src/worker.ts`) dan web (`vite build`, adapter-node) berhasil |
| Worker BullMQ (`bun run dev:worker`) | `billing_worker_started` dengan antrean `pusara-billing` dan pola `*/15 * * * *`; job startup selesai (`billing_sweep_job_done`); key `bull:pusara-billing:repeat:billing-sweep-schedule` terdaftar di Redis. BullMQ menulis peringatan anjuran Redis ≥ 6.2 (lokal 5.0.14.1), job tetap berjalan |
| Sapuan manual (`bun run job:sweep`) | berjalan (`billing_sweep_done`, `touchedOrders` 1 pada data demo) |
| QA Settings personal (Playwright) | 49/50 cek lulus (satu-satunya FAIL adalah assertion console error dari tes negatif password salah yang disengaja): tabs Profile/Password/Two-Factor Auth/Appearance, setup QR + setup key, enable 6 digit, 8 recovery codes, regenerate, disable, tema Light/Dark/System tersimpan dan diterapkan sebelum render, user dropdown + Log out, 1440px dan 390px |
| QA browser admin (Playwright) | dashboard, kavling 2x10 5 state, pengaturan situs, alur pengaturan developer dan Manajer: tanpa error console, tanpa overflow horizontal di 1440px dan 390px |
| QA resolusi & peta kavling vertikal (Playwright) | 390/390 cek lulus pada 1920×1080, 1920×1200, 2560×1440, 2560×1600, 3840×2160, 3840×2400, 1440×900, dan 390×844: semua rute admin + `/masuk` tanpa overflow horizontal, root font 16px (FHD) / 21.33px (2K/QHD) / 32px (4K/UHD), sidebar collapsed 4.75rem, user dropdown dan dialog kavling di dalam viewport, peta kavling 2 baris × 10 kartu vertikal tanpa label baris/kolom, tiap blok seragam satu tipe, blok A/B sejajar di desktop, tanpa console error |
| QA canvas `design/canvas.html` peta vertikal (Playwright `file://`) | 46/46 cek lulus pada 1440px dan 390px: mockup kavling 2 blok (A Medium, B Large) × 20 chip vertikal 3:5 tanpa label baris/kolom, klik chip memperbarui panel detail, tanpa overflow dan console error |
| Canvas `design/canvas.html` (Playwright via `file://`) | 85 cek PASS, 0 gagal, 0 console/page error (1440px dan 390px): 20 entitas ERD, 6 layar UI (dashboard, kavling, pesanan, tagihan, pengaturan, settings semuanya ber-tag Tailscale), alur + simulator, tab Settings, keyboard |
| `scripts/dev-up.ps1` / `dev-down.ps1` | siklus stop → start teruji; `/api/health/ready` kembali `ready` |

Belum diukur: target p95 API di PRD (baru berupa target, belum pengukuran). `docker-compose.yml` root belum dijalankan karena Docker tidak tersedia di mesin ini.
