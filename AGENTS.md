# AGENTS.md — Panduan Kerja Agen di Repositori Pusara

Repositori ini adalah sistem manajemen taman pemakaman **Pusara** (R1): RESTful API TypeScript (Bun + Elysia), PostgreSQL 18 melalui PgBouncer transaction pooling, Redis, BullMQ, dan frontend admin SvelteKit + Tailwind CSS. Tidak ada frontend untuk customer: web admin hanya diakses lewat node Tailscale `grave-admin` (Tailscale Serve), sedangkan API publik di `api.grave.web.id`. Dokumen produk lengkap ada di [`PRD-Pusara.md`](PRD-Pusara.md); sistem visual di [`DESIGN.md`](DESIGN.md); ringkasan arsitektur interaktif di [`design/canvas.html`](design/canvas.html).

## Perintah

Semua perintah dari root repositori.

| Tujuan | Perintah |
|---|---|
| Infrastruktur lokal (PG proyek 55432, PgBouncer 6432, Redis 6379) | `.\scripts\dev-up.ps1` / `.\scripts\dev-down.ps1` |
| API dev (4788) | `bun run dev:api` |
| Worker BullMQ | `bun run dev:worker` |
| Web dev (5173) | `bun run dev:web` |
| Migrasi / seed / reset | `bun run db:migrate` / `bun run db:seed` / `bun run db:reset` |
| Typecheck API + cek web | `bun run typecheck` |
| Test API | `bun run test` |
| Build API + web | `bun run build` |
| Sapuan billing manual | `bun run job:sweep` |

**Package manager hanya `bun` / `bunx`.** Dilarang `npm`, `npx`, `pnpm`, `yarn`.

## Aturan Keras

1. **Jangan menyentuh `F:\Herd\grave`.** Repositori itu referensi domain; semua perubahan hanya di repositori ini.
2. **Jangan commit atau push kecuali diminta eksplisit.** Bila diminta commit: Conventional Commits (`feat(scope):`, `fix(scope):`, `docs:`, `chore:`), lalu langsung push ke branch aktif.
3. **PostgreSQL proyek ada di cluster `.local/pgdata` port 55432.** Jangan menyentuh cluster global port 5432. Migrasi, seed, dan reset memakai `DATABASE_MIGRATE_URL` (koneksi langsung); runtime API memakai `DATABASE_URL` lewat PgBouncer 6432 dengan `prepare=false`.
4. **Jangan pernah menaikkan `prepare` menjadi `true`** atau menambah session state di koneksi runtime — PgBouncer memakai transaction pooling.
5. **Rahasia tidak masuk repo.** `.env` diabaikan git; contoh hanya di `.env.example`. Jangan mencatat password, token, atau isi cookie ke log/audit.
6. **Tidak ada hard delete untuk data keuangan, pelanggan, pesanan, kavling, dan audit.** Pembatalan memakai status atau `archived_at`.
7. **Jangan mengubah `migrations/0001_init.sql` yang sudah diterapkan.** Tambahkan file SQL baru bernomor urut di `apps/api/migrations/`.

## Backend (`apps/api`)

- Runtime: Bun 1.4, Elysia 1.4, `postgres` (postgres.js), `ioredis`, `bullmq`. Tidak ada Drizzle ORM di kode.
- Struktur: `src/routes/*.ts` (validasi + HTTP) → `src/services/*.ts` (aturan bisnis + transaksi) → SQL. Rute tidak mengakses database langsung untuk logika bisnis; panggil service.
- `db/client.ts`: `sql` untuk runtime (`prepare: false`), `createAdminSql()` untuk migrasi/seed/reset. Tipe `Db`, `Tx`, `Queryable` dipakai agar fungsi service bisa menerima transaksi.
- `lib/validate.ts` (`Checker`): semua validasi input memberi `errors[] { path, message }` yang dipetakan UI ke field. Error domain memakai helper `lib/errors.ts` (`conflict`, `unprocessable`, `forbidden`, `notFound`, dll.) sehingga respons berbentuk `{ code, message, errors }`.
- **Urutan pendaftaran Elysia penting**: `.onError(...)` harus didaftarkan SEBELUM `.use(api)` di `src/app.ts`, kalau tidak error dari route plugin lolos sebagai 500.
- **Urutan kunci mutasi keuangan** (hindari deadlock):
  - `POST /orders` (`createOrder`): `lockIdempotency(tx, "order", idem)` → plot `FOR UPDATE` → request `FOR UPDATE` (bila ada).
  - `POST /invoices/:id/payments` (`recordPayment`): `lockIdempotency(tx, "payment", idem)` → cek replay → pre-lookup invoice → `lockOrder(tx, order_id)` → invoice `FOR UPDATE`.
  - Konfirmasi/tolak/void pembayaran, void invoice, dan sapuan billing: pre-lookup → `lockOrder` → invoice `FOR UPDATE` → payment `FOR UPDATE` (bila ada).
  - `lockOrder` = `pg_advisory_xact_lock(hashtext('pusara:order'), hashtext(orderId))`; `lockIdempotency` = `pg_advisory_xact_lock(hashtext('pusara:idem'), hashtext(scope:key))` (lihat `services/billing.ts`).
  - Setelah dana berubah panggil `recomputeInvoice` / `recomputeOrder` (lihat `services/payments.ts`); jangan mengubah status invoice/pesanan/kavling secara manual dari rute.
- `Idempotency-Key` wajib untuk `POST /orders` dan `POST /invoices/:id/payments`. Replay payload sama mengembalikan 200 `{ replayed: true }`; payload berbeda dengan kunci sama ditolak 409 `IDEMPOTENCY_CONFLICT`.
- Peran: `developer`, `owner`, `manager`, `finance`.
  - `ADMIN_ROLES` = developer + owner: profil lokasi (`PUT /site`), rekening bank (`POST/DELETE /site/banks`), pengguna (`/users`). Manajer tidak termasuk.
  - `OPERATIONS_ROLES` = developer + owner + manager: klaster, blok, tipe kavling, kavling + batch, pencatatan pemakaman, pelanggan, permintaan booking, pesanan dan pembatalannya. Nama konstanta adalah `OPERATIONS_ROLES` (bukan `OPERATOR_ROLES`).
  - `FINANCE_ROLES` = developer + owner + finance: konfirmasi/tolak/void pembayaran, void invoice, audit log.
  - `ALL_ROLES` = keempat peran: baca data operasional dan laporan, serta `POST /invoices/:id/payments` (Manajer selalu menghasilkan `pending`).
  - Di Pengaturan, manajer dapat mengubah klaster & blok (`canOperate`), sedangkan profil lokasi, rekening, dan pengguna hanya untuk owner/developer (`canAdmin`); audit hanya untuk finance/owner/developer (`canFinance`).
  - Owner tidak dapat membuat/mengubah akun owner atau developer, tidak dapat mengubah peran/status sendiri; developer aktif terakhir tidak dapat diturunkan/dinonaktifkan (`LAST_DEVELOPER`, `CANNOT_MODIFY_SELF`).
- Nomor dokumen: kavling `SITE-CLUSTER-BLOCK-NNN`, `ORD-YYYY-NNNN`, `INV-YYYY-NNNN`, `PAY-YYYY-NNNN`, `REQ-YYYY-NNNN`, `CUS-NNNNNN` melalui `code_sequences`.
- Uang `bigint` rupiah; postgres.js mengembalikan `bigint` sebagai string → konversi `Number(...)`/`::text` secara sadar. Waktu `timestamptz` UTC; tanggal bisnis dihitung pada zona situs (`Asia/Makassar`).
- Aturan pembayaran inti (jangan dilonggarkan tanpa mengubah PRD + test): DP minimal 10% dibulatkan ke atas ke kelipatan Rp 1.000; tenor 1–36; sisa dibagi rata dan angsuran terakhir menyerap pembulatan; invoice penuh/DP harus dibayar tepat sebesar sisa; parsial hanya untuk invoice angsuran; overpayment ditolak; pembayaran tidak boleh bertanggal masa depan.
- Worker (`src/worker.ts`, `bun run dev:worker`) memakai BullMQ `upsertJobScheduler('billing-sweep-schedule', { pattern: '*/N * * * *' })` pada antrean `pusara-billing` (N = `SWEEP_INTERVAL_MINUTES`, default 15), menjalankan satu job sapuan saat start, lalu menjalankan `sweepAndInvalidate()` yang idempoten. Job manual: `bun run job:sweep`.
- Akun & 2FA (`src/routes/account.ts`, `src/routes/auth.ts`, `src/services/session.ts`, `src/lib/totp.ts`, `src/lib/crypto.ts`):
  - `GET/PATCH /auth/profile`, `POST /auth/password`, `POST /auth/2fa/setup|enable|disable|recovery-codes|recovery-codes/regenerate`.
  - Login dengan 2FA aktif tidak langsung membuat sesi: `POST /auth/login` mengembalikan `twoFactorRequired: true` dan challenge Redis `psr:2fa:<sha256>` (TTL 5 menit); `POST /auth/2fa/verify` menerima kode TOTP 6 digit atau recovery code `XXXX-XXXX`.
  - Secret TOTP dan recovery code dienkripsi AES-256-GCM (`encryptText`/`decryptText` di `lib/crypto.ts`, format `v1:iv:tag:ct` base64url) dengan kunci turunan `TWO_FACTOR_KEY` (wajib minimal 32 karakter di produksi).
  - Tabel `user_two_factor_settings` (satu baris per pengguna; `secret_encrypted`, `pending_secret_encrypted`, `enabled_at`, `last_used_step` untuk replay guard) dan `user_recovery_codes` (8 kode, `used_at`). Kode QR SVG dibuat dengan `qrcode`.
  - Ganti password mencabut sesi lain pengguna (`revokeOtherUserSessions`); reset password oleh admin dan perubahan status pengguna mencabut seluruh sesi (`revokeUserSessions`).
- Seed (`src/db/seed.ts`): data master (referensi, situs, 4 akun, tipe kavling, 4 klaster x 2 blok x 20 kavling) selalu idempoten. Data contoh transaksi (pelanggan, pesanan, permintaan, pembayaran, pemakaman) hanya diisi di non-produksi; di produksi dilewati kecuali `SEED_DEMO_DATA=true`. Seed tidak mencetak password ke log.
- Test integration memakai database `pusara_test` + Redis nyata: `bun run test` (46 test, preload `tests/setup.ts`). Jangan menonaktifkan rate limit di produksi; di test memakai `RATE_LIMIT_DISABLED=true`.

## Frontend (`apps/web`)

- SvelteKit 2 + Svelte 5 runes (`$props`, `$state`, `$derived`, `$derived.by`, `$effect`, snippets) + Tailwind CSS 4 + `@sveltejs/adapter-node`. Jangan memakai sintaks Svelte 4 (`export let`, `$:`).
- Semua panggilan API browser melalui proxy same-origin `/api/[...path]`; server load memakai `serverApi` dari `$lib/server/api.ts` dan meneruskan cookie sesi. Web tidak pernah mengakses database. Sesi dijaga `hooks.server.ts` (`psr_session`, HttpOnly, SameSite=Lax).
- **UI tidak memakai `alert`, `confirm`, atau `prompt`.** Gunakan `Modal.svelte` (tutup lewat backdrop/Escape) dan toast (`$lib/toast.svelte.ts`: `toastSuccess`, `toastError`, `toastInfo`).
- Klien API: `api<T>(path, { method, body, idempotencyKey })` di `$lib/api.ts`; error dilempar sebagai `ApiError` dengan `status`, `code`, `errors[]`, `field(path)`, `firstError`. Petakan `errors[]` ke field form; error 401 diarahkan ke `/masuk?next=`.
- Idempotency di klien: `newIdempotencyKey(prefix)`; simpan kunci per tanda tangan payload dan pakai ulang saat retry. Buat kunci baru setelah payload berubah atau sukses.
- Ikon hanya dari registri `ICONS` di `$lib/icons.ts` melalui `<Icon name="..." />`. Jangan menulis SVG lepas di komponen; tambahkan ikon baru ke registri.
- Format uang, tanggal, label, dan warna status hanya dari `$lib/format.ts` (`formatMoney`, `formatCompactMoney`, `formatDate`, `formatDateTime`, `formatInputDate`, `LABELS`, `TONES`, `canOperate`, `canFinance`, `canAdmin`, `roleLabel`). Jangan menduplikasi peta label.
- State tab/filter mengikuti `data` dari server load; perubahan filter ringan memakai `history.replaceState` agar URL dapat dibagikan tanpa menumpuk riwayat.
- Setelah mutasi yang mempengaruhi layout (profil situs, rekening), panggil `invalidateAll()` dari `$app/navigation` agar data `+layout.server.ts` segar.
- Gaya: token dan kelas komponen di `src/app.css` (lihat `DESIGN.md`). Jangan menambah warna di luar token; jangan memakai `@apply` untuk kelas kustom yang tidak dikenal Tailwind (mis. `.tabular` — tulis properti CSS langsung).
- Judul halaman memakai `<svelte:head><title>… | Pusara</title></svelte:head>`.
- Akses admin: `data.user` (`id`, `name`, `email`, `role`) dan `data.site` tersedia di semua halaman anak `/app` dari `+layout.server.ts`.
- **Hanya ada area kerja admin**: tidak ada route publik untuk customer. `/` redirect 307 ke `/app`; `/masuk` memuat tombol akun demo hanya saat mode pengembangan (`data.showDemoAccounts`).
- **Pola UI global**:
  - Nama fungsi dan aksi UI dalam Bahasa Inggris (`Collapse sidebar`/`Expand sidebar`, `user toggle`/`user dropdown`/`user menu`, `topbar`, `breadcrumb`, `page transition`, `hover state`, `tooltip`, `dialog`, `modal`, `drawer`, `tabs`, `recovery codes`, `Settings`, `Log out`, `Close`). Kalimat penjelas tetap Bahasa Indonesia.
  - `sidebar toggle` berada di `topbar` dekat `breadcrumb`; kartu user di bawah sidebar membuka `user dropdown` (tertutup default, terbuka ke atas) berisi identitas, `Settings`, dan `Log out`. Pilihan collapse disimpan di `localStorage` (`psr-sidebar-collapsed`).
  - Halaman `/app/settings` (Settings personal) memakai `tabs`: `Profile`, `Password`, `Two-Factor Auth`, `Appearance`; tab disimpan di query `?tab=`. `/app/pengaturan` tetap pengaturan situs.
  - Alur 2FA: konfirmasi password → status `Disabled` → `Enable 2FA` → modal QR + setup key (`or, enter the code manually`, tombol copy) → verifikasi 6 digit → status `Enabled` → kartu `2FA Recovery Codes` (`View Recovery Codes`/`Hide Recovery Codes`, `Regenerate Codes`, 8 kode) → `Disable 2FA`.
  - `Appearance` menyediakan `Light`, `Dark`, `System`; pilihan disimpan di perangkat (`localStorage` `psr-theme`) lewat `$lib/theme.svelte.ts` dan diterapkan sebelum render pertama oleh skrip inline di `app.html`. Token dark ada di `:root[data-theme="dark"]` pada `app.css`.
  - `page transition` memakai fade + geser pendek 120–200ms (`.page-enter`); `dropdown`, `modal`, dan `tooltip` memakai transisi singkat; `prefers-reduced-motion: reduce` dihormati. Jangan menambah ornamen atau loop yang mengalihkan perhatian.
  - Tanggal dan waktu di UI diformat mengikuti timezone perangkat klien (`$lib/format.ts`); database dan server tetap UTC.
- `Modal.svelte` memakai `aria-label="Close"` untuk tombol tutup; ikon dari `ICONS` (`$lib/icons.ts`).
- **Resolusi desktop wajib**: 1920×1080, 1920×1200, 2560×1440, 2560×1600, 3840×2160, 3840×2400. `app.css` menskalakan root `font-size` secara fluid di atas 1920px (`clamp(1rem, 0.8334vw, 2rem)`) sehingga 2K/QHD dan 4K/UHD proporsional; konten utama dibatasi `max-w-7xl`. Jangan memakai `px` tetap untuk sidebar, grid, atau modal — pakai skala `rem`/`vw`/`dvh`. Verifikasi tanpa overflow horizontal, teks terpotong, atau dialog keluar viewport di keenam resolusi.
- **Peta kavling vertikal**: kartu kavling berbentuk vertikal (rasio 3:5, nomor di atas, tipe di bawah); 1 blok tampil sebagai 2 baris × 10 kartu tanpa label baris/kolom, dibaca kiri ke kanan lalu atas ke bawah; blok A dan B sejajar pada `xl`. Tiap blok seragam satu tipe (Blok A Medium 001–020, Blok B Large 001–020).

## Basis Data

- Tabel utama (20): `sites`, `site_bank_accounts`, `clusters`, `blocks`, `plot_types`, `plots`, `customers`, `emergency_contacts`, `booking_requests`, `orders`, `payment_agreements`, `installment_schedules`, `invoices`, `payments`, `burials`, `users`, `audit_logs`, `code_sequences`, `user_two_factor_settings`, `user_recovery_codes`.
- Migrasi: `0001_init.sql` (skema awal; jangan diubah), `0002_plot_layout.sql` (Large 150 x 200 cm, Family nonaktif, kapasitas blok 20), `0003_two_factor.sql` (tabel 2FA per pengguna), `0004_uniform_block_types.sql` (blok seragam satu tipe: A Medium, B Large; kavling reserved/sold tidak diubah).
- Partial unique index `orders_one_active_per_plot` pada `orders(plot_id)` untuk status aktif (`booking`, `active`, `completed`); satu pesanan hanya satu kavling, harga tipe di-snapshot ke pesanan (`orders.unit_price`, `orders.plot_type_name`).
- Status kavling: `available`, `reserved`, `sold`, `blocked`. Status pembayaran: `pending`, `confirmed`, `rejected`, `voided` (label UI "Void"); invoice memakai `void`.
- Status tampilan petak di UI (derived, tanpa status DB baru): `available` Tersedia, `reserved` Dipesan, `payment` Proses Pembayaran (ada payment `pending` pada invoice non-void order aktif), `paid` Lunas (`sold` atau order `completed`), `blocked` Diblokir. Dihitung di `GET /plots` (`displayStatus`, `billing`, `pendingPayment`) dan dipetakan di `$lib/format.ts` (`PLOT_DISPLAY_STATUS`, tone `plotDisplay`, `.plot-cell[data-state]`).
- Tata letak seed: 4 klaster x 2 blok (A, B) x 20 kavling; tiap blok seragam satu tipe: Blok A 001–020 Medium 120 x 200 cm Rp 7.500.000, Blok B 001–020 Large 150 x 200 cm Rp 9.000.000. Peta `/app/kavling` menampilkan tiap blok sebagai 2 baris x 10 kartu vertikal. Tipe `Family` nonaktif (migrasi `0002_plot_layout.sql`), kapasitas blok default 20.
- `code_sequences(key, value)` dengan `INSERT … ON CONFLICT DO UPDATE RETURNING`.
- Hak akses role aplikasi (`DATABASE_APP_ROLE=pusara_app`) diberikan otomatis oleh `migrate.ts` setelah migrasi.

## Konvensi Kode dan Bahasa

- Komentar dan pesan pengguna dalam Bahasa Indonesia; identifier kode dalam Bahasa Inggris.
- Anti-AI-slop: dilarang frasa "dalam lanskap", "selain itu" berulang, "tak terbantahkan", "secara signifikan", "menandai era baru", pembuka "Di era modern ini…". Dilarang memakai kata **"anatomi"** — gunakan "struktur" atau "arsitektur". Pertahankan istilah teknis Inggris (invoice, ledger, idempotency, pending, void, thread, build, dll.).
- Jangan menambah dependensi baru tanpa alasan jelas; utamakan yang sudah ada (Elysia, postgres.js, ioredis, BullMQ, Tailwind).
- Sebelum menyatakan selesai: `bun run typecheck`, `bun run test`, dan `bun run --cwd apps/web build` harus lulus. `svelte-check` saat ini 0 error (warning `state_referenced_locally` masih ada dan tidak menggagalkan build).
- Variabel lingkungan produksi wajib: `DATABASE_URL` (`prepare=false`), `TWO_FACTOR_KEY` (≥32 karakter), `CORS_ORIGINS`, `SESSION_COOKIE_NAME`, `REDIS_URL`. `DATABASE_MIGRATE_URL` hanya diperlukan proses migrate/seed/reset (bukan runtime API/worker); `RATE_LIMIT_DISABLED=true` ditolak di produksi. Lihat `apps/api/src/env.ts`.
- Jangan menghapus atau menimpa pekerjaan pengguna yang tidak terkait. Jangan reset database (`db:reset`) kecuali untuk pengembangan/test; itu menghapus seluruh data.

## Akun Awal (hasil `db:seed`)

| Peran | Email | Password |
|---|---|---|
| Developer | `nuxtcraft@gmail.com` | `Tidaktau` |
| Owner | `pemilik@pusarasejahtera.id` | `Pusara2026!` |
| Manajer | `manajer@pusarasejahtera.id` | `Pusara2026!` |
| Keuangan | `keuangan@pusarasejahtera.id` | `Pusara2026!` |

Akun developer (`nuxtcraft@gmail.com`) adalah akun teknis untuk studi kasus bisnis klien ini; akun owner adalah akun klien (`pemilik@pusarasejahtera.id`). Jangan menukar peran keduanya di seed atau dokumen.

## Deploy

- Produksi: GitHub Actions (`.github/workflows/deploy.yml`) → image GHCR `ghcr.io/magusidris/grave-api` dan `grave-web` (tag `1.0.0`, `latest`, `<sha>`, context root) → server EC2 `/srv/grave` (compose dari repo infra `stacks/grave.yml`) → migrasi + seed via container one-off → `up -d`.
- API publik lewat Caddy `api.grave.web.id` → `grave-api:4788`; web admin hanya lewat Tailscale Serve node `grave-admin` (`https://grave-admin.tail37d551.ts.net`). Tidak ada record DNS maupun blok Caddy untuk `grave.web.id`.
- Database produksi: database `grave` owner `grave` (migrasi), runtime `grave_app` via PgBouncer, Redis logical DB 6. Runbook lengkap: repo infra `docs/GRAVE-DEPLOY.md`.

## Jebakan yang Sudah Diketahui

- `pg_ctl start` di PowerShell: jangan di-pipe ke `| Out-Null`; postgres mewarisi handle stdout dan pipeline menggantung. `scripts/dev-up.ps1` memakai `Start-Process` dengan redirect file.
- Setelah infrastruktur di-restart, `/api/health/ready` bisa melaporkan `redis: false` selama 2–3 detik sampai ioredis menyambung ulang.
- Tabel responsif di mobile: `tbody` harus `grid-cols-1` dan sel flex sebaiknya membungkus konten dalam satu elemen agar `data-label` dan isi tidak meluber.
- Template `code_sequences` dan format kode diuji di `apps/api/tests/api.test.ts`; ubah keduanya bersamaan.
- `design/canvas.html` berdiri sendiri (tanpa build, tanpa dependensi lokal); jaga agar tetap dapat dibuka lewat `file://`.
- Di mobile, `user dropdown` ada di dalam drawer sidebar; buka drawer dulu untuk mengakses `Settings` atau `Log out`.
- `data-theme` dipasang sebelum render oleh skrip inline di `app.html` agar tema tidak berkedip; jangan memindahkannya ke `onMount`.
- API dev dengan `bun run --hot` tidak selalu memuat route baru; restart proses saat menambah file route.
- Test 2FA memakai `TWO_FACTOR_KEY` di `tests/setup.ts`; jangan mengubahnya tanpa menjalankan ulang test (secret terenkripsi akan gagal didekripsi).
- Root `font-size` di `app.css` diskalakan fluid di atas 1920px; jangan menimpa `html { font-size }` dari komponen dan jangan memakai `px` tetap untuk lebar/tinggi layout (pakai `rem`/`vw`/`dvh`), kecuali nilai dekoratif tipis seperti shadow atau border.
