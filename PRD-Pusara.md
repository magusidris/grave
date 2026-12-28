# PRD Pusara: Sistem Manajemen Taman Pemakaman

Versi: 1.0 (R1)
Tanggal: 27 Desember 2026
Status: Disetujui sebagai baseline R1 dan diimplementasikan pada repository ini
Referensi domain: `F:\Herd\grave` (Laravel + Inertia Vue, prototipe)
Referensi arsitektur: `F:\Projects\Live\kiosa` (Bun + Elysia + PostgreSQL + PgBouncer + Redis + SvelteKit)

## 1. Ringkasan

Pusara adalah sistem manajemen taman pemakaman untuk satu operator yang mengelola kavling di satu atau beberapa lokasi. Sistem menangani peta kavling, pelanggan, pemesanan, skema pembayaran penuh atau cicilan, tagihan, verifikasi pembayaran, catatan pemakaman, laporan, audit, serta pengaturan akun dengan two-factor authentication.

R1 dibangun ulang dari nol dengan backend RESTful API TypeScript (Bun, Elysia, postgres.js, PostgreSQL 18 melalui PgBouncer transaction pooling, Redis, BullMQ) dan frontend admin SvelteKit 2, Svelte 5, Tailwind CSS 4. Tidak ada frontend untuk customer: web admin hanya diakses lewat node Tailscale `grave-admin` (Tailscale Serve), sedangkan API publik dilayani di `api.grave.web.id`. Referensi `F:\Herd\grave` dipakai sebagai sumber domain, bukan sebagai kode yang disalin.

Kalimat nilai produk: **"Catat setiap kavling, pemesanan, dan rupiah di satu tempat yang bisa dipertanggungjawabkan."**

## 2. Audit Proyek Referensi

### 2.1 Yang sudah ada di `F:\Herd\grave`

- Tabel master: gelar, provinsi, kota, kecamatan, jenis identitas, hubungan kontak darurat, bank, metode pembayaran.
- Pengguna staf dengan Spatie permission, pelanggan (`customers`) dengan kolom identitas, dan kontak darurat.
- Lokasi (`grave_sites`), rekening lokasi (`grave_site_banks`), klaster, blok, batas blok (`grave_block_limits`), tipe kavling, kavling (`graves`), dan tanda tangan pengguna (`user_signs`).
- Tabel transaksi sudah dirancang tetapi belum memiliki alur: `orders`, `order_items`, `payment_agreements`, `installment_schedules`, `invoices`, `invoice_payments`.
- Halaman admin untuk pelanggan (index/create), klaster, blok, kavling, tipe, master data, pengguna, peran, dan izin. Dashboard masih placeholder.

### 2.2 Celah yang harus ditutup

| Area | Kondisi di referensi | Dampak | Keputusan Pusara |
|---|---|---|---|
| Identitas | `users` dan `customers` sama-sama menyimpan password, NIK, dan alamat | Data ganda, risiko kebocoran | Pelanggan hanya di `customers`; staf hanya di `users`; tidak ada login pelanggan di R1 |
| Kepemilikan data | Kueri tidak dibatasi lokasi; `grave_types` dibuat tanpa `site_id`; `sequence` klaster global | Data antar lokasi dapat tercampur | Semua entitas operasional memiliki `site_id`; akses API memakai `site_id` aktif; kode klaster unik per lokasi |
| Kode kavling | Dibentuk dari inisial nama situs dan klaster, rawan tabrakan setelah 999 atau blok Z | Kode tidak stabil | Format `SITE-CLUSTER-BLOCK-001`; `sequence` unik per blok; dibuat di transaksi dengan row lock |
| Kapasitas | `grave_block_limits` tidak dipakai | Tidak ada kontrol kapasitas | R1 membatasi jumlah kavling per blok (default 20 = 2 baris x 10 kavling, dapat diubah) dan menolak batch yang melewati batas |
| Transaksi | Tabel order, agreement, cicilan, invoice, pembayaran tidak punya controller, service, atau UI | Tidak ada alur uang yang dapat diuji | State machine eksplisit, service transaksional, rekalkulasi status dari ledger pembayaran |
| Uang | Tidak ada validasi kelebihan bayar, pembatalan, void, atau idempotency | Saldo dan status bisa salah | Pembayaran idempoten, overpayment ditolak, void tanpa hapus data, seluruh mutasi masuk audit |
| Pemakaman | Model kavling berhenti di status `sold` | Kavling terjual tidak bisa ditelusuri siapa yang dimakamkan | Entitas `burials` 1:1 per kavling di R1, hanya untuk kavling `sold` |
| Publik | Tidak ada kanal permintaan | Calon pembeli harus datang atau menelepon | Endpoint `POST /api/public/booking-requests` untuk formulir eksternal yang masuk ke antrean staf; tidak ada frontend customer, web admin hanya lewat Tailscale |
| Keamanan | `$guarded = []`, tidak ada policy, validasi tipis, tanpa audit | Risiko mass assignment dan perubahan tanpa jejak | DTO tervalidasi, RBAC di API, rate limit Redis, sesi server-side, 2FA TOTP + recovery codes terenkripsi, audit append-only |
| Observability | Tidak ada health check, job, atau cache | Gangguan dan tagihan jatuh tempo tidak terpantau | `GET /api/health` (liveness) dan `GET /api/health/ready` (database + Redis), log JSON untuk startup/error, BullMQ untuk overdue dan kedaluwarsa booking |

### 2.3 Perubahan model dari referensi

1. Satu pesanan membeli tepat satu kavling. Tabel `order_items` dihapus dari desain; penambahan layanan lain masuk change order di R2.
2. `grave_sites`, `grave_clusters`, `grave_blocks`, `grave_types`, `graves` menjadi `sites`, `clusters`, `blocks`, `plot_types`, `plots`. Istilah UI: "kavling" untuk plot.
3. Klaster memiliki `code` 2–4 huruf kapital yang stabil (`^[A-Z]{2,4}$`, contoh `ASK`, `CMP`). Nama blok dan nomor urut kavling tidak dihitung ulang saat data lain berubah.
5. `invoices` dan `payments` menjadi sumber kebenaran keuangan. Status order, agreement, schedule, dan kavling direkalkulasi dalam transaksi yang sama setelah pembayaran dibuat, dikonfirmasi, ditolak, atau di-void.
6. `tenants` tidak ada di R1. Satu deployment melayani satu operator. Struktur `site_id` menyiapkan dukungan multi-lokasi tanpa membebani UI R1.

## 3. Tujuan, Prinsip, dan Ruang Lingkup

### 3.1 Tujuan R1

1. Staf dapat menemukan kavling yang tersedia dalam dua klik dari peta kavling.
2. Setiap rupiah yang diterima dapat dilacak ke invoice, pesanan, pelanggan, dan petugas yang mencatat atau memverifikasi.
3. Pesanan baru tidak pernah membuat dua pembeli memesan kavling yang sama, termasuk saat dua permintaan masuk bersamaan.
4. Tagihan dan booking yang melewati tenggat ditandai otomatis oleh worker tanpa mengubah data secara destruktif.
5. Calon pembeli dapat mengirim permintaan lewat `POST /api/public/booking-requests` tanpa akun; akses ke web admin terkunci di tailnet lewat node `grave-admin`.

### 3.2 Prinsip produk

- **Satu sumber kebenaran.** Status kavling, invoice, cicilan, dan pesanan dihitung server, bukan di browser.
- **Uang tidak pernah dihapus.** Koreksi memakai void atau reject dengan alasan dan jejak audit.
- **Kode stabil.** Kode kavling, pesanan, invoice, dan pembayaran tidak berubah setelah terbit.
- **UI mengikuti keputusan.** Dashboard menjawab "apa yang perlu ditindaklanjuti hari ini", bukan memajang empat kartu angka tanpa tindakan.
- **Simpel di permukaan.** Staf melihat satu workspace admin dengan navigasi berkelompok, `user dropdown`, dan Settings personal bertabs; API publik hanya mengekspos permintaan booking tanpa data pelanggan.

### 3.3 Ruang lingkup

| Termasuk R1 | Di luar R1 (R2/R3) |
|---|---|
| Satu operator, satu lokasi aktif (model siap multi-lokasi) | Multi-tenant white-label dan subdomain |
| Peta kavling, batch tambah kavling, batas per blok, blokir kavling | Denah geografis GIS, QR code fisik, import denah |
| Formulir permintaan via API publik, konversi ke pesanan; Settings personal, 2FA, Appearance | Frontend customer, pembayaran online (payment gateway), portal pelanggan |
| Pelanggan dan kontak darurat | Akun pelanggan dan login pelanggan |
| Pesanan tunai penuh dan cicilan | Change order, diskon, denda keterlambatan otomatis |
| Invoice, pembayaran, verifikasi, reject, void, idempotency | Refund otomatis, jurnal akuntansi double-entry |
| Catatan pemakaman 1:1 per kavling | Kapasitas pemakaman keluarga, pemindahan jenazah |
| Laporan, ekspor CSV, audit log, pengguna dan peran | Notifikasi WhatsApp/email nyata, template dokumen PDF |
| Worker overdue dan kedaluwarsa booking | Antrean reminder dan campaign |

## 4. Pengguna dan Hak Akses

| Peran | Deskripsi | Hak utama |
|---|---|---|
| `developer` | Akun teknis untuk pemeliharaan, wajib ada untuk proyek klien | Semua akses bisnis dan teknis, termasuk pengguna dan audit; tidak dapat diturunkan atau dinonaktifkan oleh owner |
| `owner` | Pemilik bisnis (akun klien) | Semua akses bisnis, pengaturan lokasi, pengguna non-developer, laporan, audit |
| `manager` | Operasional pemasaran dan kavling | Dashboard, kavling, tipe, klaster, blok, pelanggan, pesanan (buat, batalkan jika belum ada pembayaran terkonfirmasi), permintaan, catat pemakaman, catat pembayaran (status pending), laporan, lihat tagihan |
| `finance` | Keuangan dan penagihan | Dashboard, lihat pesanan dan pelanggan, tagihan, catat pembayaran langsung terkonfirmasi, konfirmasi, tolak, void, laporan, lihat audit |

Aturan akun:

- Pada proyek klien, `nuxtcraft@gmail.com` adalah `developer`, bukan owner. Owner memakai akun klien yang ditetapkan saat onboarding. Seed lokal memakai `pemilik@pusarasejahtera.id` sebagai owner contoh.
- Pengguna nonaktif tidak dapat login dan sesi aktifnya ditolak pada permintaan berikutnya.
- `owner` dan `developer` dapat membuat pengguna dengan peran `manager` atau `finance`. Hanya `developer` yang dapat membuat atau mengubah akun `developer` dan `owner`.
- Peran tidak disimpan di cookie atau browser. Setiap permintaan membaca pengguna dari database.
- Setiap pengguna dapat mengelola Settings personal (`/app/settings`): Profile, Password, Two-Factor Auth, dan Appearance. 2FA per pengguna bersifat opsional, dikonfigurasi sendiri, dan saat aktif login memerlukan kode TOTP 6 digit atau recovery code.
- Akses web admin hanya lewat tailnet (Tailscale Serve node `grave-admin`); tidak ada login customer.

Matriks izin ringkas:

| Aksi | developer | owner | manager | finance |
|---|---|---|---|---|
| Lihat dashboard dan laporan | ya | ya | ya | ya |
| Ubah profil lokasi dan rekening bank | ya | ya | tidak | tidak |
| Tambah/ubah klaster, blok, tipe kavling, kavling, batch kavling | ya | ya | ya | tidak |
| Buat dan ubah pelanggan | ya | ya | ya | tidak |
| Buat pesanan dan batalkan pesanan belum dibayar | ya | ya | ya | tidak |
| Catat pemakaman | ya | ya | ya | tidak |
| Catat pembayaran (pending) | ya | ya | ya | tidak |
| Catat pembayaran (langsung confirmed) | ya | ya | tidak | ya |
| Konfirmasi, tolak, void pembayaran; void invoice | ya | ya | tidak | ya |
| Kelola pengguna | ya | ya (non-developer) | tidak | tidak |
| Lihat audit log | ya | ya | tidak | ya (hanya baca) |

Di kode, grup izin ditulis sebagai konstanta peran:

- `ADMIN_ROLES` = `developer`, `owner` — profil lokasi, rekening bank, pengguna.
- `OPERATIONS_ROLES` = `developer`, `owner`, `manager` — klaster, blok, tipe kavling, kavling, pemakaman, pelanggan, permintaan booking, pesanan dan pembatalannya.
- `FINANCE_ROLES` = `developer`, `owner`, `finance` — void invoice, konfirmasi/tolak/void pembayaran, audit log.
- `ALL_ROLES` = keempat peran — baca data operasional, laporan, dan `POST /invoices/:id/payments` (Manajer selalu menghasilkan `pending`).

## 5. Model Domain dan Aturan Bisnis

### 5.1 Struktur lokasi dan kavling

- **Site (lokasi)**: satu taman pemakaman. Memiliki kode 3 sampai 4 huruf kapital, nama, alamat, kontak, zona waktu (default `Asia/Makassar`), dan rekening bank.
- **Cluster (klaster/taman)**: pembagian area di dalam lokasi. Memiliki `code` 2 sampai 4 huruf kapital unik per lokasi, nama, deskripsi, dan urutan tampilan.
- **Block (blok)**: pembagian di dalam klaster. Nama 1 sampai 2 karakter alfanumerik kapital, unik per klaster, urut. Batas kapasitas default 20 kavling per blok (kolom `capacity`, boleh diubah selama belum terlampaui). Satu blok ditata 2 baris x 10 kavling: baris 1 (`sequence` 001–010) bertipe Medium, baris 2 (`sequence` 011–020) bertipe Large.
- **Plot type (tipe kavling)**: nama, ukuran `width_cm` x `height_cm`, harga rupiah, deskripsi, status aktif. Mengikuti data lama `db_grave`: Medium 120 x 200 cm Rp 7.500.000 dan Large 150 x 200 cm Rp 9.000.000. Harga adalah harga jual saat ini; perubahan harga tidak mengubah `unit_price` pesanan yang sudah terbit. Tipe `Family` dari seed lama dinonaktifkan lewat migrasi `0002_plot_layout.sql`.
- **Plot (kavling)**: anggota satu blok dan satu tipe. Kode `SITE-CLUSTER-BLOCK-NNN`, contoh `TPS-MLT-A-001`. `sequence` berurutan per blok dan tidak didaur ulang.

Status kavling:

| Status | Arti | Cara masuk |
|---|---|---|
| `available` | Dapat dipesan | Awal, blokir dibuka, pesanan dibatalkan atau kedaluwarsa tanpa pembayaran terkonfirmasi |
| `reserved` | Terkunci oleh pesanan aktif | Pesanan dibuat |
| `sold` | Lunas dan menjadi milik pelanggan | Semua invoice pesanan lunas |
| `blocked` | Tidak dijual sementara | Hanya dari `available`, wajib catatan alasan |

Status tampilan petak di UI diturunkan dari status kavling dan data pembayaran order aktif (tanpa status DB baru): `Tersedia` (`available`), `Dipesan` (`reserved` tanpa payment `pending`), `Proses Pembayaran` (`reserved` dengan minimal satu payment `pending` pada invoice non-void), `Lunas` (`sold` atau order `completed`), dan `Diblokir` (`blocked`). API `GET /plots` mengembalikan `displayStatus`, `billing` (total tagihan, dibayar, sisa, pending, overdue), dan `pendingPayment` terbaru; filter `state` memakai nilai tampilan tersebut.

Aturan:

- BR-PLOT-01: pesanan hanya untuk kavling `available` dan tipe aktif.
- BR-PLOT-02: satu kavling hanya boleh punya satu pesanan pada status `booking`, `active`, atau `completed`. Dijaga oleh partial unique index dan row lock.
- BR-PLOT-03: batch tambah kavling membuat `count` kavling berurutan dalam satu transaksi. Jika hasil melebihi kapasitas blok, seluruh batch ditolak `422 BLOCK_CAPACITY_EXCEEDED`.
- BR-PLOT-04: kavling dengan pesanan aktif atau catatan pemakaman tidak dapat dihapus. R1 tidak menyediakan hapus kavling; kavling dapat diblokir.
- BR-PLOT-05: perubahan tipe hanya boleh saat kavling `available` atau `blocked`.

### 5.2 Pelanggan

- Pelanggan memiliki kode `CUS-000001`, nama lengkap, gelar (opsional), jenis dan nomor identitas (opsional saat prospek, wajib sebelum akad cicilan menurut kebijakan operator), telepon, email, alamat, wilayah, catatan, dan daftar kontak darurat.
- Satu pelanggan dapat memiliki banyak pesanan yang sudah selesai atau dibatalkan, tetapi hanya satu pesanan aktif pada satu waktu per kavling. Tidak ada batas jumlah kavling atas nama pelanggan.
- Nomor identitas unik jika diisi. Telepon tidak unik karena anggota keluarga dapat berbagi nomor, tetapi dipakai untuk pencarian.
- Kontak darurat: hubungan, nama, telepon, email, alamat, dan satu kontak utama. Menghapus pelanggan berarti mengarsipkan (`archived_at`), bukan menghapus baris.
- Pelanggan dengan pesanan berstatus `booking` atau `active` tidak dapat diarsipkan.

### 5.3 Permintaan publik

- Pengunjung mengirim nama, telepon, email opsional, kavling yang diminati (opsional, harus `available`), dan pesan.
- Setiap permintaan mendapat kode `REQ-YYYY-0001`, status `new`.
- Staf mengubah status menjadi `contacted` atau `closed`. Jika pesanan dibuat dari permintaan, status menjadi `converted` dan `converted_order_id` terisi.
- Rate limit: 10 permintaan per jam per alamat IP.

### 5.4 Pesanan

Kode pesanan `ORD-YYYY-0001`.

Field utama: lokasi, pelanggan, kavling, tipe (snapshot), `unit_price` (snapshot harga tipe), `admin_fee` (default 0), `total_amount = unit_price + admin_fee`, skema (`full` atau `installment`), status, `expires_at`, catatan, pembuat, waktu selesai atau batal.

Status pesanan:

| Status | Arti | Transisi |
|---|---|---|
| `booking` | Kavling dikunci, menunggu pembayaran pertama | Dibuat; menjadi `active` saat DP lunas (cicilan) atau `completed` saat lunas (penuh) |
| `active` | Cicilan berjalan | Semua invoice lunas menjadi `completed`; pembatalan tanpa pembayaran terkonfirmasi tidak mungkin terjadi di sini |
| `completed` | Lunas | Pembayaran terkonfirmasi di-void dan tidak ada pemakaman, kembali ke `active` atau `booking` sesuai sisa pembayaran |
| `cancelled` | Dibatalkan staf | Hanya jika belum ada pembayaran terkonfirmasi dan belum ada pemakaman |
| `expired` | Kedaluwarsa otomatis | Hanya jika belum ada pembayaran terkonfirmasi dan `expires_at` terlewati |

Aturan:

- BR-ORD-01: total harus sama dengan `unit_price + admin_fee`, keduanya bilangan bulat rupiah nonnegatif; `total_amount > 0`.
- BR-ORD-02: skema `full` membuat satu invoice `full` dengan jatuh tempo `hari ini + 3 hari` (zona waktu lokasi). `expires_at` sama dengan akhir hari jatuh tempo.
- BR-ORD-03: skema `installment` mewajibkan `down_payment` minimal 10% dari total, dibulatkan ke atas ke kelipatan 1.000 rupiah, dan lebih kecil dari total. Tenor 1 sampai 36 bulan.
- BR-ORD-04: sisa `remaining = total - down_payment`. Angsuran bulanan `base = floor(remaining / tenor)`. Angsuran terakhir `last = remaining - base * (tenor - 1)`. `base` harus minimal 1 rupiah. Jumlah seluruh jadwal ditambah DP selalu sama dengan total.
- BR-ORD-05: jadwal angsuran jatuh tempo setiap bulan pada tanggal yang sama dengan tanggal pesanan, dimulai satu bulan setelahnya. Jika tanggal tidak ada di bulan tujuan, dipakai hari terakhir bulan tersebut. `last_payment_date` adalah jatuh tempo angsuran terakhir.
- BR-ORD-06: invoice DP jatuh tempo `hari ini + 3 hari`; `expires_at` pesanan sama dengan akhir hari itu. Invoice angsuran berstatus `issued` sejak pesanan dibuat.
- BR-ORD-07: pesanan baru, invoice, jadwal, dan perubahan status kavling dibuat dalam satu transaksi database. Jika salah satu gagal, tidak ada yang tersimpan.
- BR-ORD-08: pemesanan hanya boleh untuk kavling `available`; pelanggan harus ada atau dibuat dalam transaksi yang sama.
- BR-ORD-09: `idempotency-key` pada pembuatan pesanan mencegah duplikasi saat klik ganda atau retry jaringan. Kunci yang sama dengan payload berbeda menghasilkan `409 IDEMPOTENCY_CONFLICT`.

### 5.5 Perjanjian pembayaran, jadwal, invoice, dan pembayaran

- **Payment agreement** dibuat untuk skema cicilan: total, DP, tenor, `installment_amount` (base), `final_installment_amount`, tanggal pesanan, `last_payment_date`, status (`active`, `completed`, `overdue`, `cancelled`).
- **Installment schedule**: nomor 1 sampai tenor, jatuh tempo, `amount_due`, `amount_paid`, status (`pending`, `paid`, `overdue`, `cancelled`).
- **Invoice**: kode `INV-YYYY-0001`, jenis (`full`, `down_payment`, `installment`), total, `paid_amount`, jatuh tempo, status (`issued`, `partially_paid`, `paid`, `overdue`, `void`), waktu terbit, lunas, atau void, alasan void.
- **Payment**: kode `PAY-YYYY-0001`, invoice, pelanggan, jumlah, tanggal bayar, metode, referensi, catatan, status (`pending`, `confirmed`, `rejected`, `voided`), pencatat, pemeriksa, waktu, alasan.

Status invoice dihitung ulang server dari pembayaran `confirmed`:

1. `void` tetap `void`.
2. `paid_amount = jumlah payment confirmed`.
3. Jika `paid_amount >= total_amount`: `paid`.
4. Jika `due_date < hari ini` (zona waktu lokasi): `overdue`.
5. Jika `paid_amount > 0`: `partially_paid`.
6. Selain itu: `issued`.

Aturan pembayaran:

- BR-PAY-01: pembayaran hanya untuk invoice berstatus `issued`, `partially_paid`, atau `overdue`. Invoice `paid` atau `void` menolak pembayaran `409 INVOICE_NOT_PAYABLE`.
- BR-PAY-02: jumlah harus bilangan bulat rupiah lebih dari 0 dan tidak boleh melebihi sisa tagihan (`422 OVERPAYMENT`).
- BR-PAY-03: invoice `full` dan `down_payment` wajib dibayar tepat sebesar sisa tagihan. Pembayaran sebagian hanya untuk invoice `installment` (`422 PARTIAL_NOT_ALLOWED`).
- BR-PAY-04: `manager` mencatat pembayaran sebagai `pending`; `finance`, `owner`, dan `developer` dapat mencatat langsung `confirmed` atau `pending`.
- BR-PAY-05: hanya `finance`, `owner`, `developer` yang dapat mengonfirmasi, menolak, atau mem-void pembayaran. Penolakan dan void wajib alasan.
- BR-PAY-06: `pending` tidak menambah `paid_amount` dan tidak mengubah status invoice. `rejected` dan `voided` juga tidak.
- BR-PAY-07: saat pembayaran dikonfirmasi, seluruh status invoice, schedule, agreement, pesanan, dan kavling direkalkulasi dalam transaksi yang sama.
- BR-PAY-08: void pembayaran terkonfirmasi ditolak `409 BURIAL_EXISTS` jika kavling pesanan sudah memiliki catatan pemakaman. Tanpa pemakaman, status kembali mengikuti ledger: kavling `sold` kembali `reserved`, pesanan `completed` kembali `active` (cicilan) atau `booking` (penuh), invoice dan schedule mengikuti nilai terbaru.
- BR-PAY-09: satu invoice dapat memiliki beberapa pembayaran sebagian (khusus angsuran). Total pembayaran confirmed tidak pernah melebihi total invoice.
- BR-PAY-10: `idempotency-key` unik per pembayaran. Mengirim ulang kunci yang sama dengan invoice dan jumlah yang sama mengembalikan pembayaran yang sudah ada; kombinasi berbeda menghasilkan `409 IDEMPOTENCY_CONFLICT`.

Status schedule dihitung ulang:

- `cancelled` jika invoice terkait `void`.
- `paid` jika invoice terkait `paid`.
- `overdue` jika jatuh tempo terlewati dan belum lunas.
- `pending` selain itu.

Status agreement dihitung ulang:

- `cancelled` jika pesanan `cancelled` atau `expired`.
- `completed` jika semua invoice terkait `paid`.
- `overdue` jika ada invoice belum lunas yang jatuh tempo terlewati.
- `active` selain itu.

### 5.6 Pembatalan, kedaluwarsa, dan penjadwalan ulang

- Staf `manager`, `owner`, atau `developer` dapat membatalkan pesanan dengan alasan. Pembatalan ditolak `409 PAYMENT_EXISTS` jika ada pembayaran `confirmed`, dan `409 BURIAL_EXISTS` jika sudah ada pemakaman. Invoice yang belum lunas di-`void`, pembayaran `pending` di-`rejected` dengan alasan pembatalan, jadwal menjadi `cancelled`, agreement `cancelled`, kavling kembali `available`.
- Worker menjalankan sapuan setiap 15 menit:
  - Menandai invoice dan schedule `overdue` jika melewati jatuh tempo.
  - Mengubah pesanan `booking` tanpa pembayaran `confirmed` yang melewati `expires_at` menjadi `expired`, mem-void invoice, menolak pembayaran pending, dan mengembalikan kavling ke `available`.
  - Menolak perubahan apa pun pada pesanan yang sudah memiliki pembayaran `confirmed`.
- R1 tidak memiliki refund otomatis. Pembayaran terkonfirmasi hanya dapat dikoreksi melalui void oleh peran keuangan sebelum pemakaman dicatat. Refund dana ke pelanggan adalah proses manual di luar sistem dan dicatat di catatan audit.

### 5.7 Pemakaman

- Satu kavling memiliki paling banyak satu catatan pemakaman di R1 (BR-BUR-01). Kapasitas keluarga masuk R2.
- Pemakaman hanya untuk kavling `sold` yang memiliki pesanan `completed` (BR-BUR-02).
- Field wajib: nama almarhum, tanggal wafat, tanggal pemakaman. Opsional: NIK almarhum, tanggal lahir, catatan.
- Catatan pemakaman tidak dapat dihapus. Koreksi data dilakukan lewat perubahan yang tercatat di audit (R1: tidak ada endpoint ubah; koreksi dilakukan lewat migrasi data atau rilis berikutnya).
- Setelah pemakaman tercatat, pembayaran yang menopang pesanan tidak dapat di-void (BR-PAY-08).

## 6. Kebutuhan Fungsional

### 6.1 Publik (API)

Tidak ada frontend untuk customer; web admin hanya diakses staf lewat Tailscale. Permukaan publik hanya API `/api/public/*` untuk formulir eksternal.

| ID | Kebutuhan |
|---|---|
| FR-PUB-01 | `GET /public/site` mengembalikan profil lokasi, tipe kavling aktif, dan ringkasan ketersediaan nyata per klaster dan tipe (cache 60 detik) |
| FR-PUB-02 | `GET /public/plots` hanya mengembalikan kavling `available` dengan filter klaster, blok, dan tipe, tanpa data pelanggan atau nominal pesanan |
| FR-PUB-03 | `POST /public/booking-requests` menerima `{name, phone, email?, plotId?, message?}`, rate limit 10 permintaan/jam per IP, dan mengembalikan kode `REQ-YYYY-NNNN` |
| FR-PUB-04 | Root web `/` redirect 307 ke `/app`; halaman `/masuk` adalah satu-satunya halaman tanpa sesi |

### 6.2 Autentikasi dan pengguna

| ID | Kebutuhan |
|---|---|
| FR-AUTH-01 | Login email dan password, rate limit per IP dan email, respons generik untuk kredensial salah |
| FR-AUTH-02 | Sesi server-side di Redis, cookie `HttpOnly`, `SameSite=Lax`, `Secure` di produksi, masa berlaku 12 jam |
| FR-AUTH-03 | Logout menghapus sesi Redis dan cookie |
| FR-AUTH-04 | Owner/developer dapat membuat pengguna, mengubah nama/peran/status, dan mereset password; aturan eskalasi peran berlaku |
| FR-AUTH-05 | Perubahan peran atau penonaktifan pengguna berlaku pada permintaan berikutnya tanpa menunggu sesi habis; reset password admin mencabut seluruh sesi pengguna |
| FR-AUTH-06 | Login dengan 2FA aktif memerlukan langkah verifikasi (`POST /auth/2fa/verify`) berupa kode TOTP 6 digit atau recovery code; challenge berlaku 5 menit dan sekali pakai |

### 6.3 Dashboard

| ID | Kebutuhan |
|---|---|
| FR-DASH-01 | Menampilkan pendapatan terkonfirmasi bulan berjalan, total piutang belum lunas, kavling tersedia, dan kavling terjual dari query nyata |
| FR-DASH-02 | Daftar "Perlu tindak lanjut": invoice overdue, pembayaran pending, pesanan booking yang segera kedaluwarsa, permintaan publik baru |
| FR-DASH-03 | Ringkasan kavling per klaster (tersedia, dipesan, terjual, diblokir) dan pembayaran terkonfirmasi terbaru |
| FR-DASH-04 | Setiap item tindak lanjut menaut ke halaman terkait |

### 6.4 Kavling, klaster, blok, tipe

| ID | Kebutuhan |
|---|---|
| FR-PLOT-01 | Peta kavling menampilkan kavling per klaster dan blok dalam 2 baris x 10 kartu vertikal (rasio 3:5, nomor di atas, tipe di bawah, tanpa label baris/kolom; Blok A Medium 001-020, Blok B Large 001-020), dengan warna status tampilan (Tersedia, Dipesan, Proses Pembayaran, Lunas, Diblokir) yang disertai teks atau label |
| FR-PLOT-02 | Filter klaster, blok, status tampilan, dan pencarian kode; klik kavling menampilkan detail, ringkasan pembayaran (total, dibayar, sisa, pending, overdue), daftar invoice, riwayat pesanan, dan aksi sesuai status |
| FR-PLOT-03 | Tambah kavling batch: pilih klaster, blok, tipe, jumlah; kode dibuat otomatis; kapasitas blok dicek |
| FR-PLOT-04 | Blokir kavling `available` dengan alasan; buka blokir menjadi `available` |
| FR-PLOT-05 | CRUD klaster dan blok di Pengaturan; blok dan klaster hanya dapat dihapus jika belum memiliki kavling |
| FR-PLOT-06 | CRUD tipe kavling; tipe dengan kavling terkait tidak dapat dihapus, hanya dinonaktifkan |
| FR-PLOT-07 | Catat pemakaman dari detail kavling `sold`; tampilkan data pemakaman bila ada |

### 6.5 Pelanggan dan permintaan

| ID | Kebutuhan |
|---|---|
| FR-CUST-01 | Daftar pelanggan dengan pencarian nama, telepon, atau NIK dan filter arsip |
| FR-CUST-02 | Form pelanggan: identitas, kontak, alamat, wilayah (provinsi, kota, kecamatan saling bergantung), dan kontak darurat |
| FR-CUST-03 | Validasi field di bawah input, error backend 422 dipetakan ke field |
| FR-CUST-04 | Halaman detail menampilkan data pelanggan, kontak darurat, daftar pesanan, dan status arsip |
| FR-CUST-05 | Halaman permintaan publik: daftar, filter status, ubah status ke contacted/closed, tautan buat pesanan dengan data terisi |

### 6.6 Pesanan

| ID | Kebutuhan |
|---|---|
| FR-ORD-01 | Daftar pesanan dengan filter status dan pencarian kode, nama pelanggan, atau kode kavling |
| FR-ORD-02 | Form pesanan baru: pelanggan terdaftar atau pelanggan baru, kavling tersedia, skema penuh atau cicilan, DP dan tenor untuk cicilan, catatan; ringkasan total dan jadwal dihitung di klien dari harga kavling dan diverifikasi ulang server |
| FR-ORD-03 | Detail pesanan menampilkan status, pelanggan, kavling, rincian harga, jadwal angsuran, daftar invoice, dan aksi yang diizinkan |
| FR-ORD-04 | Batalkan pesanan belum dibayar dengan alasan |
| FR-ORD-05 | Permintaan publik yang ditautkan berubah menjadi `converted` saat pesanan berhasil dibuat |

### 6.7 Tagihan dan pembayaran

| ID | Kebutuhan |
|---|---|
| FR-INV-01 | Daftar tagihan dengan filter status (issued, partially_paid, paid, overdue, void) dan pencarian kode, pelanggan, atau kavling |
| FR-INV-02 | Detail tagihan: rincian, jatuh tempo, sisa, riwayat pembayaran, dan aksi catat pembayaran |
| FR-INV-03 | Catat pembayaran dengan jumlah, tanggal, metode, referensi, catatan; kirim header idempotency dari form |
| FR-INV-04 | Konfirmasi, tolak, dan void pembayaran dengan alasan; hanya peran keuangan |
| FR-INV-05 | Void invoice hanya untuk invoice tanpa pembayaran confirmed, dengan alasan |
| FR-INV-06 | Status invoice, jadwal, agreement, pesanan, dan kavling berubah otomatis sesuai aturan bagian 5.5 |

### 6.8 Laporan, audit, dan pengaturan

| ID | Kebutuhan |
|---|---|
| FR-REP-01 | Ringkasan periode: pendapatan terkonfirmasi, piutang jatuh tempo, jumlah pesanan baru, rasio koleksi |
| FR-REP-02 | Rincian pendapatan terkonfirmasi per metode pembayaran, pesanan baru dan nilainya per klaster + tipe kavling, serta aging piutang (current/lancar, 1–30, 31–60, 61–90, >90 hari) |
| FR-REP-03 | Ekspor CSV daftar tagihan dan pembayaran sesuai filter periode dan status |
| FR-AUD-01 | Audit log append-only untuk login, perubahan kavling, pelanggan, pesanan, pembayaran, pengguna, dan pengaturan |
| FR-AUD-02 | Halaman audit dengan filter jenis entitas dan batas baris; hanya developer, owner, finance |
| FR-SET-01 | Pengaturan lokasi (nama, alamat, kontak, telepon, email, website, deskripsi) dan rekening bank; hanya developer dan owner |
| FR-SET-02 | Data referensi (gelar, jenis identitas, hubungan, metode pembayaran, bank, wilayah) tersedia untuk form, dikelola lewat migrasi/seed |
| FR-SET-03 | Klaster dan blok dapat dikelola developer, owner, dan manajer di tab Klaster & blok |
| FR-ACC-01 | Settings personal (`/app/settings`) dengan tabs `Profile`, `Password`, `Two-Factor Auth`, `Appearance`; tab aktif disimpan di query `?tab=` |
| FR-ACC-02 | Profile: ubah nama dan email dengan validasi unik; Password: verifikasi password saat ini, password baru minimal 8 karakter, mencabut sesi lain |
| FR-ACC-03 | Two-Factor Auth: konfirmasi password → `Disabled` → `Enable 2FA` → modal QR + setup key (`or, enter the code manually`, tombol copy) → verifikasi 6 digit → `Enabled` → kartu `2FA Recovery Codes` (`View Recovery Codes`/`Hide Recovery Codes`, `Regenerate Codes`, 8 kode) → `Disable 2FA`; regenerate dan disable memerlukan password |
| FR-ACC-04 | Login dengan 2FA aktif meminta verifikasi kode TOTP atau recovery code (challenge 5 menit); TOTP memakai window ±1 langkah dengan replay guard; recovery code sekali pakai |
| FR-ACC-05 | Appearance: `Light`, `Dark`, `System`, disimpan di perangkat dan diterapkan sebelum render pertama |

## 7. Pengalaman Pengguna

### 7.1 Arah visual

- Nama produk: **Pusara**. Nada: tenang, tertib, manusiawi. Tidak memakai warna duka yang berlebihan atau estetika teknologi gelap.
- Warna inti: latar gading `#F7F4EE`, permukaan `#FFFDF9`, tinta hijau tua `#1C2A24`, primer hijau hutan `#1F4D3D`, aksen kuningan `#A45F22` yang dipakai hemat untuk aksi utama dan penanda fokus.
- Tipografi: Fraunces untuk judul (memberi bobot dan kehangatan editorial), Manrope untuk isi dan angka. Angka uang memakai angka tabular.
- Motif identitas: **peta kavling** empat petak, satu petak beraksen. Motif yang sama muncul di logo teks, panel merek halaman masuk, dan peta kavling admin.
- Tema: arah utama terang (gading), dengan pilihan `Light`, `Dark`, `System` di Settings > `Appearance` (default mengikuti perangkat). Pilihan disimpan di perangkat dan diterapkan sebelum render pertama sehingga tidak ada kilatan tema. Token dark menimpa token yang sama di `:root[data-theme="dark"]`.
- Pola UI global: `sidebar toggle` di `topbar` dekat `breadcrumb` (`Collapse sidebar`/`Expand sidebar`); kartu user di bawah sidebar membuka `user dropdown` berisi identitas, `Settings`, dan `Log out`; `page transition` fade + geser pendek 120–200ms; `hover state`, `tooltip`, `dialog`/`modal`/`drawer` dengan transisi singkat; `prefers-reduced-motion: reduce` dihormati.
- Sudut: 4px untuk input dan tombol kecil, 8px untuk tombol dan field, 12px untuk panel, 20px untuk bingkai hero. Tidak semua elemen berbentuk kapsul.
- Bayangan hanya untuk panel yang mengambang di atas konten (sheet detail kavling dan dialog); kartu lain memakai garis tipis.

### 7.2 Peta halaman

Masuk:

- `/masuk` halaman login staf (langkah verifikasi 2FA bila aktif).
- `/` redirect 307 ke `/app`. Tidak ada frontend customer.

Admin (prefix `/app`, wajib login):

| Rute | Isi |
|---|---|
| `/app` | Dashboard tindak lanjut |
| `/app/kavling` | Peta kavling, filter, detail, blokir, catat pemakaman, tambah batch |
| `/app/tipe-kavling` | Daftar dan form tipe kavling |
| `/app/pelanggan` | Daftar pelanggan |
| `/app/pelanggan/baru` | Form pelanggan baru |
| `/app/pelanggan/[id]` | Detail dan ubah pelanggan |
| `/app/pemesanan` | Daftar pesanan dan permintaan publik |
| `/app/pemesanan/baru` | Form pesanan baru |
| `/app/pemesanan/[id]` | Detail pesanan |
| `/app/tagihan` | Daftar tagihan |
| `/app/tagihan/[id]` | Detail tagihan, pembayaran, verifikasi |
| `/app/laporan` | Laporan dan ekspor |
| `/app/pengaturan` | Pengaturan situs. Tab `?tab=lokasi` **Lokasi & rekening**, **Klaster & blok** (`?tab=wilayah`), **Pengguna** (hanya owner/developer), **Referensi & audit** (audit hanya finance/owner/developer). Manajer dapat mengubah klaster & blok; profil lokasi dan rekening hanya owner/developer |
| `/app/settings` | Settings personal. Tabs `Profile`, `Password`, `Two-Factor Auth`, `Appearance` |

### 7.3 Perilaku responsif

- Target resolusi desktop wajib: FHD 1920×1080, 1920×1200, 2K/QHD 2560×1440, 2560×1600, 4K/UHD 3840×2160, 3840×2400; mobile 390px dan tablet tetap didukung.
- Di atas 1920px root `font-size` diskalakan fluid (`clamp(1rem, 0.8334vw, 2rem)`) sehingga seluruh UI proporsional pada 2K/QHD dan 4K/UHD; konten utama dibatasi `max-w-7xl`. Lebar/tinggi layout memakai satuan relatif (`rem`, `vw`, `dvh`), bukan `px` tetap.
- Navigasi admin memakai sidebar pada layar 1024px ke atas; pada layar lebih kecil sidebar menjadi `drawer` yang dibuka dari `topbar`. `sidebar toggle` berada di `topbar` dekat `breadcrumb`. Item aktif ditandai bentuk dan bobot, bukan hanya warna.
- Peta kavling menampilkan 1 blok sebagai 2 baris x 10 kartu vertikal tanpa label baris/kolom; tiap blok seragam satu tipe (Blok A Medium, Blok B Large); blok A dan B sejajar pada `xl`.
- Tabel admin berubah menjadi kartu bertumpuk di bawah 768px; tidak ada scroll horizontal pada halaman. Tabel dengan banyak kolom boleh memiliki pembungkus gulir internal hanya untuk data perbandingan.
- Semua target sentuh minimal 44 x 44px. Dialog dapat ditutup dengan Escape dan klik backdrop. Fokus terlihat jelas.
- Form memakai `novalidate`; validasi dilakukan di klien dan server dengan pesan di bawah field, bukan balon validasi bawaan browser.

### 7.4 Empty, loading, dan error state

- Empty state menyebut sebab dan aksi berikutnya, contoh: "Belum ada kavling di blok ini. Tambah kavling untuk mulai memesan."
- Loading state pada navigasi memakai indikator tipis di atas konten; tombol submit menampilkan teks proses dan nonaktif selama mengirim.
- Error API ditampilkan sebagai banner dengan tindakan yang dapat dilakukan; halaman error SvelteKit dipakai untuk kegagalan load.

## 8. Arsitektur Teknis

### 8.1 Komponen

```mermaid
flowchart LR
  B[Browser admin di tailnet] -->|https grave-admin.tail37d551.ts.net| T[Tailscale Serve node grave-admin]
  T --> W[SvelteKit admin grave-web :3000]
  W -->|server load & serverApi| A[Elysia API grave-api :4788]
  W -->|proxy same-origin /api| A
  C[Klien API / Caddy api.grave.web.id] --> A
  A --> P[PgBouncer :6432]
  P --> D[(PostgreSQL 18 :5432 db grave)]
  A --> R[(Redis db 6)]
  A -->|enqueue / upsertJobScheduler| Q[BullMQ queue pusara-billing]
  Q -->|job terjadwal| K[Worker BullMQ grave-worker]
  K --> P
  K --> R
  M[Migrasi, seed via container one-off] -->|koneksi owner grave langsung| D
```

- Web admin tidak pernah terhubung langsung ke database. Semua data melalui API. Server load dan form action memanggil API lewat `serverApi()` (`$lib/server/api.ts`); panggilan dari browser melewati proxy same-origin SvelteKit `/api/[...path]`, sehingga cookie sesi hanya berlaku di origin web. Web admin hanya dijangkau lewat Tailscale Serve; tidak ada blok Caddy atau DNS untuk `grave.web.id`.
- API runtime terhubung ke PgBouncer dengan `prepare: false` sebagai role `grave_app`. Migrasi, seed, dan reset memakai `DATABASE_MIGRATE_URL` (koneksi owner `grave` langsung ke PostgreSQL); runtime API/worker tidak memerlukannya.
- Redis menyimpan sesi, challenge 2FA, rate limit, cache respons publik/dashboard, dan antrean BullMQ (logical DB 6 di server bersama).
- Worker berjalan sebagai proses terpisah (`bun run dev:worker`, atau `bun run --cwd apps/api worker`) dengan antrean `pusara-billing` (`QUEUE_NAME`) dan jadwal berulang setiap `SWEEP_INTERVAL_MINUTES` menit (default 15) melalui `upsertJobScheduler('billing-sweep-schedule', { pattern: '*/N * * * *' })`. Saat start worker juga menjalankan satu job sapuan langsung. Sapuan manual: `bun run job:sweep`.
- Pengembangan lokal: `scripts/dev-up.ps1` menyalakan PostgreSQL proyek (55432), PgBouncer (6432), dan Redis (6379); layanan dijalankan dengan `bun run dev:api`, `bun run dev:worker`, dan `bun run dev:web`. `scripts/dev-down.ps1` mematikannya tanpa menyentuh cluster PostgreSQL global di port 5432.

### 8.2 Struktur repository

```
grave/
  PRD-Pusara.md
  DESIGN.md
  README.md
  AGENTS.md
  docker-compose.yml
  .env.example
  .dockerignore
  bun.lock
  .github/workflows/deploy.yml
  design/canvas.html
  apps/api/
    Dockerfile
    migrations/{0001_init.sql, 0002_plot_layout.sql, 0003_two_factor.sql}
    src/
      app.ts, index.ts, worker.ts, env.ts, redis.ts
      db/{client.ts, migrate.ts, seed.ts, reset.ts}
      lib/{codes.ts, crypto.ts, dates.ts, db-utils.ts, errors.ts, money.ts, totp.ts, validate.ts}
      middleware/auth.ts
      routes/{health, auth, account, public, dashboard, reference, clusters, plot-types, plots, customers, requests, orders, invoices, reports, audit, users, settings}.ts
      services/{audit.ts, billing.ts, cache.ts, customers.ts, orders.ts, payments.ts, rate-limit.ts, session.ts, site.ts}
      jobs/{billing-sweep.ts, run-sweep.ts}
    tests/{api.test.ts, setup.ts}
  apps/web/
    Dockerfile
    src/
      app.css, app.html, hooks.server.ts
      lib/{api.ts, customer-form.ts, format.ts, icons.ts, theme.svelte.ts, toast.svelte.ts, types.ts}
      lib/server/api.ts
      lib/components/{CustomerFields, EmptyState, Icon, Logo, Modal, StatusBadge, Toaster}.svelte
      lib/components/settings/{SettingsSite, SettingsClusters, SettingsUsers, SettingsAudit}.svelte
      routes/
        +layout.svelte, +page.server.ts, +error.svelte
        masuk/{+page.svelte, +page.server.ts}
        app/
          +layout.server.ts, +layout.svelte, +page.svelte, +page.server.ts
          kavling/, tipe-kavling/, pelanggan/{(+page), baru/, [id]/}
          pemesanan/{(+page), baru/, [id]/}
          tagihan/{(+page), [id]/}
          laporan/, pengaturan/, settings/
        api/[...path]/+server.ts
  infra/postgres/init/01-app-role.sh
  infra/pgbouncer/{pgbouncer.ini, pgbouncer.local.ini, userlist.txt.example, userlist.local.txt}
  scripts/{dev-up.ps1, dev-down.ps1}
```

Rute API di `src/routes/*.ts` menangani validasi input dan HTTP; aturan bisnis serta transaksi keuangan ada di `src/services/*.ts` (`orders`, `payments`, `billing`, `customers`, `site`, `audit`, `cache`, `rate-limit`, `session`). Kueri baca laporan, dashboard, dan audit berada di rutenya masing-masing. Tipe database (`Db`, `Tx`, `Queryable`) berasal dari `src/db/client.ts`. Route `(public)` sudah dihapus dari web; root `/` redirect 307 ke `/app`.

### 8.3 Stack dan versi

| Lapisan | Teknologi |
|---|---|
| Runtime | Bun 1.4 |
| Backend | Elysia 1.4 (prefix `/api`), TypeScript strict, postgres.js 4 (`prepare: false`), ioredis 6, BullMQ 6; log JSON lewat `console` untuk startup, shutdown, error tak tertangani, dan job worker (belum ada access log per permintaan) |
| Database | PostgreSQL 18, UUIDv7 (`uuidv7()`), `bigint` rupiah, `timestamptz` UTC |
| Pooler | PgBouncer 1.26, transaction pooling, port 6432 |
| Cache dan antrean | Redis 5+ (lokal Laragon), BullMQ antrean `pusara-billing` |
| Frontend | SvelteKit 2, Svelte 5 runes, Tailwind CSS 4, `@sveltejs/adapter-node`, Fraunces + Manrope dimuat dari Google Fonts di `app.html` (fallback sistem); 2FA QR memakai `qrcode` di API |
| Deployment | GitHub Actions `.github/workflows/deploy.yml` → GHCR `ghcr.io/magusidris/grave-{api,web}` (`linux/amd64`, tag `1.0.0`, `latest`, `<sha>`) → server EC2 `/srv/grave` (compose `stacks/grave.yml` repo infra): api + worker + web + tailscale sidecar `grave-admin`; API publik `api.grave.web.id` via Caddy, web admin hanya lewat Tailscale Serve. Contoh Docker Compose root (`postgres`, `pgbouncer`, `redis`, `migrate`, `api`, `worker`, `web`) untuk uji lokal |

### 8.4 Konvensi database

- Nama tabel plural `snake_case` berbahasa Inggris, kolom singular `snake_case`.
- Primary key `uuid` dengan default `uuidv7()`.
- Uang disimpan sebagai `bigint` rupiah tanpa desimal. Aplikasi memakai `number`; batas aman jauh di atas nilai properti tanah. postgres.js mengembalikan `bigint` sebagai string, sehingga service mengonversi dengan `Number()` atau `::text` secara sadar.
- Waktu disimpan `timestamptz` UTC. Perbandingan tanggal bisnis memakai tanggal zona waktu lokasi (`Asia/Makassar`).
- Tidak ada hard delete untuk data keuangan, pelanggan, pesanan, kavling, dan audit. Pembatalan memakai status atau `archived_at`.
- Partial unique index `orders_one_active_per_plot` pada `orders(plot_id)` untuk status `booking`, `active`, `completed`.
- `payments.idempotency_key` unik per situs; `orders.idempotency_key` unik per situs. Replay dengan kunci dan payload sama mengembalikan `200 { replayed: true }`; payload berbeda ditolak `409 IDEMPOTENCY_CONFLICT`.
- `code_sequences(key primary key, value bigint)` menghasilkan nomor urut tahunan dengan `INSERT ... ON CONFLICT DO UPDATE RETURNING` di dalam transaksi dokumennya.
- Migrasi berupa file SQL berurutan di `apps/api/migrations/` dan diterapkan oleh `bun run db:migrate`: `0001_init.sql` (skema awal, tidak diubah), `0002_plot_layout.sql` (Large 150 x 200 cm Rp 9.000.000, Family nonaktif, kapasitas blok 20), `0003_two_factor.sql` (`user_two_factor_settings`, `user_recovery_codes`). Total 20 tabel. Setelah migrasi, `migrate.ts` memberi grant ke role aplikasi bila `DATABASE_APP_ROLE` diisi (mis. `pusara_app`; produksi memakai `scripts/grave-app-grants.sql` di repo infra); bila kosong, grant dilewati (diatur DBA).
- Tabel 2FA: `user_two_factor_settings` (PK `user_id`, `secret_encrypted`, `pending_secret_encrypted`, `enabled_at`, `last_used_step` bigint, timestamp) dan `user_recovery_codes` (`id` bigserial, `user_id`, `code_encrypted`, `used_at`, `created_at`). Secret dienkripsi AES-256-GCM (`v1:iv:tag:ct` base64url) dengan kunci turunan `TWO_FACTOR_KEY`.
- Status aktual di `0001_init.sql`: kavling `available|reserved|sold|blocked`; permintaan `new|contacted|closed|converted`; pesanan `booking|active|completed|cancelled|expired`; agreement `active|completed|overdue|cancelled`; invoice `issued|partially_paid|paid|overdue|void`; jadwal angsuran `pending|paid|overdue|cancelled`; pembayaran `pending|confirmed|rejected|voided` (label UI: Menunggu, Terkonfirmasi, Ditolak, Void).

### 8.5 Transaksi dan konkurensi

Lock antar transaksi memakai `pg_advisory_xact_lock(hashtext(...))` untuk order (`lockOrder(tx, orderId)`) dan idempotency (`lockIdempotency(tx, scope, key)`), ditambah row lock `FOR UPDATE` pada kavling, permintaan, order, invoice, dan payment. Urutan pengambilan kunci selalu sama untuk mencegah deadlock.

- **Buat pesanan** (`createOrder`): `lockIdempotency(tx, "order", idem)` → kavling `FOR UPDATE` → permintaan `FOR UPDATE` (bila ada) → validasi status/tipe/permintaan → terbitkan kode → insert order, agreement, jadwal, invoice → kavling `reserved`, permintaan `converted` → audit log → commit.
- **Catat pembayaran** (`recordPayment`): `lockIdempotency(tx, "payment", idem)` → cek pembayaran dengan kunci sama (replay) → pre-lookup invoice → `lockOrder(tx, order_id)` → invoice `FOR UPDATE` → validasi sisa/aturan parsial/tanggal → insert payment → bila `confirmed`, `recomputeInvoice` lalu `recomputeOrder` → audit log → commit.
- **Konfirmasi, tolak, void pembayaran; void invoice**: pre-lookup → `lockOrder` → invoice `FOR UPDATE` → payment `FOR UPDATE` → validasi aturan (`PAYMENT_EXISTS`, `BURIAL_EXISTS`) → update status → `recomputeInvoice` / `recomputeOrder` → audit log → commit.
- **Batal / kedaluwarsa pesanan** (`terminateOrder`): `lockOrder` → order `FOR UPDATE` → cek pemakaman (`BURIAL_EXISTS`) dan pembayaran `confirmed` (`PAYMENT_EXISTS` untuk pembatalan; sapuan melewati order berbayar) → pembayaran `pending` di-`rejected`, invoice belum dibayar di-`void`, agreement dan jadwal `cancelled`, order `cancelled`/`expired`, kavling `available`.
- **Sapuan billing** (`jobs/billing-sweep.ts`): booking tanpa pembayaran `confirmed` yang lewat `expires_at` → `terminateOrder(..., "expired")`; invoice `issued|partially_paid|overdue` yang lewat `due_date` → `lockOrder` → invoice `FOR UPDATE` → `recomputeInvoice` + `recomputeOrder`, lalu `invalidateCaches()`. Sudah diverifikasi: booking lewat `expires_at` menjadi `expired`, kavling kembali `available`, invoice lewat jatuh tempo menjadi `overdue`, dan sapuan ulang tidak mengubah apa pun.
- Dua permintaan pesanan untuk kavling yang sama akan berurutan pada row lock; yang kedua melihat status `reserved` dan ditolak `409 PLOT_NOT_AVAILABLE`.
- Catatan verifikasi: pemisahan kunci antar-order memungkinkan transaksi order berbeda berjalan paralel selama tidak menyentuh baris yang sama; jalur yang menyentuh order yang sama selalu mengikuti urutan order → invoice → payment.

### 8.6 Format error API

Semua error memakai bentuk:

```json
{
  "code": "VALIDATION_ERROR",
  "message": "Periksa kembali isian Anda.",
  "errors": [
    { "path": "down_payment", "message": "DP minimal Rp 750.000.", "summary": "terlalu kecil" }
  ]
}
```

Kode status: 400 untuk format tidak valid, 401 belum login atau sesi habis, 403 izin kurang, 404 tidak ditemukan, 409 konflik state, 422 validasi bisnis, 429 rate limit, 500 kesalahan server. Setiap respons membawa `x-request-id`.

## 9. Kontrak API

Base path `/api` (bukan `/api/v1`). Autentikasi memakai cookie `psr_session` (cookie HttpOnly yang diset API dan diteruskan proxy web) atau header `Authorization: Bearer <token>` untuk klien API. Setiap respons membawa `x-request-id`; nilai dari klien dipakai bila cocok `^[A-Za-z0-9._-]{1,64}$`, selain itu dibuat UUID baru. Endpoint health: liveness `GET /api/health`, readiness `GET /api/health/ready` (`{ status, checks: { database, redis } }`, 503 bila salah satu gagal).

### 9.1 Auth

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| POST | `/auth/login` | publik | `{email,password}`; bila 2FA aktif mengembalikan `{twoFactorRequired:true, challenge}` (challenge Redis 5 menit) tanpa cookie; selain itu mengembalikan user, token, `expiresAt` dan set cookie |
| POST | `/auth/2fa/verify` | publik (challenge) | `{challenge, code}`; menerima kode TOTP 6 digit atau recovery code `XXXX-XXXX` sekali pakai, lalu membuat sesi dan set cookie |
| POST | `/auth/logout` | sesi | menghapus sesi dan cookie |
| GET | `/auth/me` | sesi | user aktif dan izin efektif |
| GET, PATCH | `/auth/profile` | sesi | baca/ubah nama dan email akun sendiri |
| POST | `/auth/password` | sesi | `{currentPassword, newPassword}`; verifikasi password saat ini, cabut sesi lain |
| POST | `/auth/2fa/setup` | sesi | konfirmasi password; buat secret sementara + QR SVG + setup key (belum aktif) |
| POST | `/auth/2fa/enable` | sesi | verifikasi kode 6 digit; aktifkan 2FA dan terbitkan 8 recovery codes |
| POST | `/auth/2fa/disable` | sesi | konfirmasi password; nonaktifkan 2FA dan hapus recovery codes |
| GET | `/auth/2fa/recovery-codes` | sesi | daftar 8 recovery code milik sendiri (hanya saat 2FA aktif) |
| POST | `/auth/2fa/recovery-codes/regenerate` | sesi | konfirmasi password; ganti 8 recovery codes |

### 9.2 Publik

| Method | Path | Keterangan |
|---|---|---|
| GET | `/public/site` | profil lokasi, tipe kavling aktif, ringkasan ketersediaan per klaster dan tipe |
| GET | `/public/plots?clusterId=&blockId=&typeId=` | daftar kavling `available` tanpa data pelanggan |
| POST | `/public/booking-requests` | membuat permintaan `{name, phone, email?, plotId?, message?}` |

### 9.3 Admin

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| GET | `/dashboard` | semua peran | metrik dan daftar tindak lanjut |
| GET | `/site` | semua peran | profil lokasi, rekening, ringkasan |
| PUT | `/site` | owner, developer | ubah profil lokasi |
| POST, DELETE | `/site/banks`, `/site/banks/:id` | owner, developer | kelola rekening |
| GET | `/reference` | semua peran | master data untuk form |
| GET, POST | `/clusters` | baca semua, tulis owner/developer/manager | klaster |
| PATCH, DELETE | `/clusters/:id` | owner, developer, manager | ubah atau hapus klaster kosong |
| POST | `/clusters/:id/blocks` | owner, developer, manager | tambah blok |
| PATCH, DELETE | `/blocks/:id` | owner, developer, manager | ubah atau hapus blok kosong |
| GET | `/plot-types` | semua peran | daftar tipe |
| POST, PATCH, DELETE | `/plot-types`, `/plot-types/:id` | owner, developer, manager | kelola tipe; hapus ditolak jika dipakai |
| GET | `/plots?clusterId=&blockId=&status=&typeId=&q=` | semua peran | daftar kavling dengan relasi |
| GET | `/plots/:id` | semua peran | detail kavling, pesanan terkait, pemakaman |
| POST | `/plots/batch` | owner, developer, manager | `{blockId, plotTypeId, count}` |
| PATCH | `/plots/:id` | owner, developer, manager | ubah tipe atau blokir/buka blokir |
| POST | `/plots/:id/burials` | owner, developer, manager | catat pemakaman |
| GET | `/customers?q=&archived=` | semua peran | daftar pelanggan |
| POST | `/customers` | owner, developer, manager | buat pelanggan |
| GET, PATCH, DELETE | `/customers/:id` | baca semua, tulis owner/developer/manager | detail, ubah, arsipkan |
| GET | `/requests?status=` | semua peran | permintaan publik |
| PATCH | `/requests/:id` | owner, developer, manager | ubah status |
| GET | `/orders?status=&q=` | semua peran | daftar pesanan |
| POST | `/orders` | owner, developer, manager | buat pesanan; menerima `customerId` atau `customer` baru dan `requestId` opsional |
| GET | `/orders/:id` | semua peran | detail pesanan, agreement, schedule, invoice |
| POST | `/orders/:id/cancel` | owner, developer, manager | batalkan dengan `{reason}` |
| GET | `/invoices?status=&q=&from=&to=` | semua peran | daftar invoice |
| GET | `/invoices/:id` | semua peran | detail invoice dan pembayaran |
| POST | `/invoices/:id/void` | finance, owner, developer | void invoice tanpa pembayaran confirmed |
| POST | `/invoices/:id/payments` | owner, developer, manager, finance | catat pembayaran dengan `Idempotency-Key` |
| POST | `/payments/:id/confirm` | finance, owner, developer | konfirmasi pembayaran pending |
| POST | `/payments/:id/reject` | finance, owner, developer | tolak dengan alasan |
| POST | `/payments/:id/void` | finance, owner, developer | void pembayaran confirmed dengan alasan |
| GET | `/reports/summary?from=&to=` | semua peran | ringkasan laporan |
| GET | `/reports/export?type=invoices|payments&from=&to=&status=` | semua peran | CSV |
| GET | `/audit-logs?entityType=&limit=` | finance, owner, developer | audit |
| GET, POST | `/users` | owner, developer | daftar dan buat pengguna |
| PATCH | `/users/:id` | owner, developer | ubah peran, status, nama, atau reset password |
| GET | `/health`, `/health/ready` | publik (di luar rate limit global) | liveness dan readiness (database via PgBouncer + Redis) |

## 10. Keamanan dan Privasi

- Password di-hash dengan Argon2id melalui `Bun.password`. Panjang minimal 8 karakter. Perbandingan kredensial selalu memakai verifikasi hash.
- Sesi: token acak 32 byte, disimpan di Redis sebagai hash SHA-256 dengan TTL 12 jam. Cookie `HttpOnly`, `SameSite=Lax`, `Secure` di produksi. Tidak ada JWT di browser. `revokeUserSessions` dipanggil saat pengguna dinonaktifkan/diubah/reset password; `revokeOtherUserSessions` saat pengguna mengganti password sendiri.
- Two-factor authentication (TOTP SHA-1 6 digit, langkah 30 detik, window ±1 dengan replay guard `last_used_step`; recovery code 8 buah format `XXXX-XXXX`, sekali pakai). Secret dan recovery code disimpan terenkripsi AES-256-GCM dengan kunci `TWO_FACTOR_KEY` (minimal 32 karakter, wajib di produksi; dev memakai fallback). Challenge login `psr:2fa:<sha256>` di Redis TTL 5 menit. Kegagalan verifikasi dicatat di audit (`auth.2fa_failed`); aksi akun memakai audit `account.*`.
- Login dibatasi 10 percobaan per 15 menit per IP dan email; permintaan publik 10 per jam per IP; API umum 300 permintaan per menit per pengguna atau IP.
- Semua endpoint admin memeriksa sesi dan peran di API. Proxy SvelteKit `/api/[...path]` hanya meneruskan header yang diizinkan (`cookie`, `authorization`, `content-type`, `idempotency-key`, `x-request-id`, `accept`). Perlindungan lintas situs mengandalkan cookie `SameSite=Lax` dan CORS `CORS_ORIGINS`; pemeriksaan header `Origin` eksplisit di proxy belum ada di R1 dan menjadi kandidat pengerasan.
- Validasi input dilakukan di server; output ditampilkan sebagai teks Svelte (escaping otomatis). Tidak ada `{@html}` untuk data pengguna.
- Header keamanan API: `x-content-type-options`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, `permissions-policy`, cache-control `no-store` untuk endpoint terautentikasi.
- CORS hanya untuk origin di `CORS_ORIGINS`. Web memakai proxy same-origin sehingga tidak memerlukan CORS di browser.
- Data pribadi pelanggan dan almarhum hanya untuk staf terautentikasi. Endpoint publik tidak pernah mengembalikan nama pelanggan, nominal pesanan, atau data pemakaman.
- Audit log mencatat aktor, aksi, entitas, ringkasan, dan metadata yang aman. Password, token, dan isi cookie tidak pernah dicatat.
- Secret hanya di `.env` server, tidak di repo dan tidak di bundle frontend. `.env.example` hanya berisi placeholder.
- Keterbatasan R1: belum ada unggah dokumen KTP atau bukti transfer. Jika ditambahkan, file wajib masuk object storage privat dan setiap akses dicatat.

## 11. Redis, Cache, dan Pekerjaan Latar

Prefix default `psr:` dapat diubah lewat `REDIS_KEY_PREFIX`.

| Kunci atau antrean | Isi | TTL |
|---|---|---|
| `psr:sess:<sha256>` | ID pengguna sesi (hash SHA-256 token; token mentah hanya di cookie) | 12 jam |
| `psr:usess:<userId>` | Set hash sesi milik satu pengguna (untuk pencabutan sesi saat pengguna dinonaktifkan/diubah) | 12 jam, diperpanjang saat login |
| `psr:2fa:<sha256(challenge)>` | ID pengguna yang menunggu verifikasi 2FA setelah login | 5 menit |
| `psr:rl:<scope>:<sha256-20>:<bucket>` | Counter rate limit fixed-window. Scope: `global` 300 permintaan/60 detik per IP, `login` 10 percobaan/15 menit per IP+email, `public-request` 10 permintaan/jam per IP | jendela + 5 detik |
| `psr:cache:public:site` | Profil publik dan ketersediaan kavling | 60 detik, dihapus `invalidateCaches()` saat mutasi |
| `psr:cache:dashboard` | Ringkasan dashboard | 30 detik, dihapus `invalidateCaches()` saat mutasi |
| `pusara-billing` (`QUEUE_NAME`) | Antrean BullMQ sapuan tagihan; scheduler `billing-sweep-schedule` berpola `*/N * * * *` (N = `SWEEP_INTERVAL_MINUTES`, default 15), plus satu job saat worker start | job selesai/gagal disimpan 20 terakhir |

Rate limit memakai identitas ter-hash (email/IP tidak tersimpan mentah di key). Bila Redis gagal, rate limit fail-open agar API tetap melayani, sedangkan pemeriksaan sesi tetap fail-closed dan readiness melaporkan `redis: false`.

Sapuan tagihan idempoten dan aman dijalankan berulang. Booking tanpa pembayaran `confirmed` yang melewati `expires_at` menjadi `expired`; invoice `issued`/`partially_paid`/`overdue` yang melewati `due_date` menjadi `overdue` dan jadwal serta agreement dihitung ulang; setelah sapuan, cache dashboard dan publik diinvalidasi. Job tidak mengubah pesanan yang sudah memiliki pembayaran terkonfirmasi.

## 12. Kebutuhan Non-Fungsional

| Aspek | Target R1 |
|---|---|
| Waktu respons API | p95 di bawah 300ms untuk endpoint daftar dan detail pada data 10.000 kavling, diukur lokal tanpa cache untuk query utama |
| Halaman admin | LCP di bawah 2,5 detik pada koneksi 4G (lewat tailnet); tidak ada skrip pihak ketiga yang memblokir render |
| Ketersediaan | Readiness check gagal jika DB melalui PgBouncer atau Redis tidak dapat dijangkau |
| Keamanan | Tidak ada temuan kritis atau tinggi terbuka sebelum produksi; dependency di-audit sebelum rilis |
| Aksesibilitas | Kontras teks memenuhi WCAG AA, navigasi keyboard penuh, dialog dapat ditutup Escape, target sentuh minimal 44px |
| Responsif | Diuji tanpa overflow horizontal pada 390px dan 1440px; target desktop wajib 1920×1080, 1920×1200, 2560×1440, 2560×1600, 3840×2160, 3840×2400 (390/390 cek Playwright lulus) |
| Backup | Dump PostgreSQL harian dengan retensi 14 hari di produksi; prosedur restore diuji sebelum go-live |
| Observability | Log JSON untuk startup, shutdown, error tak tertangani (dengan `requestId`), dan job worker; header `x-request-id` di setiap respons; `GET /api/health` (liveness) dan `GET /api/health/ready` (database + Redis). Access log per permintaan (metode, path, status, durasi) belum ada di R1 dan menjadi target lanjutan |
| Kualitas kode | `tsc --noEmit` bersih, `svelte-check` 0 error (68 warning `state_referenced_locally`), build produksi berhasil, 46 test API lulus |

Belum diukur di R1: angka p95 dan LCP di atas adalah target, bukan hasil pengukuran. Angka pengukuran dicatat di laporan rilis.

## 13. Deployment dan Operasi

### 13.1 Pengembangan lokal (tanpa Docker)

- PostgreSQL 18 native di cluster proyek `.local/pgdata` port 55432 dengan database `pusara` dan `pusara_test`.
- PgBouncer 1.26 Windows di port 6432 dengan transaction pooling.
- Redis dari instalasi lokal di port 6379.
- API port 4788, web port 5173, worker proses terpisah.
- Skrip `scripts/dev-up.ps1` menyalakan PostgreSQL proyek, PgBouncer, dan Redis; `scripts/dev-down.ps1` mematikannya. Skrip tidak menyentuh cluster PostgreSQL global di port 5432.

### 13.2 Produksi (server EC2 + GHCR + Tailscale)

Produksi Pusara berjalan di server EC2 bersama (`108.136.93.14`, `/srv/grave`, compose dari repo infra `stacks/grave.yml`, runbook `docs/GRAVE-DEPLOY.md`):

| Komponen | Konfigurasi |
|---|---|
| CI/CD | `.github/workflows/deploy.yml` di repo `magusidris/grave`: verify (PostgreSQL 18.6 + Redis 7.4.11 service, typecheck, 46 test, check + build web) → build/push GHCR `ghcr.io/magusidris/grave-api` dan `grave-web` (`linux/amd64`, tag `1.0.0`, `latest`, `<sha>`, context root) → SSH deploy (secret `SSH_HOST`, `SSH_USERNAME`, `SSH_KEY`) ke `/srv/grave` |
| Layanan | `api` (96 MiB, image `grave-api`, port 4788, network `edge` + `db-net`, env `env/grave-api.env`), `web` (96 MiB, image `grave-web`, port 3000, tanpa port host, alias `grave-web`, `API_URL=http://grave-api:4788`, `ORIGIN=https://grave-admin.tail37d551.ts.net`), `worker` (64 MiB, image `grave-api`, `bun run src/worker.ts`, `db-net`), `tailscale` (96 MiB, `tailscale/tailscale:v1.104.7`, `TS_HOSTNAME=grave-admin`, state `/data/grave-admin-ts`, Serve 443 → `grave-web:3000`) |
| API publik | `https://api.grave.web.id` → Caddy (`edge`) → `grave-api:4788`; DNS A `api.grave.web.id` → `108.136.93.14` DNS-only di Cloudflare sebelum Caddy start |
| Web admin | `https://grave-admin.tail37d551.ts.net` (Tailscale Serve node `grave-admin`); tidak ada blok Caddy, tidak ada record DNS untuk `grave.web.id` |
| Database | database `grave` owner `grave` (migrasi/seed via `DATABASE_MIGRATE_URL`), runtime `grave_app` (CRUD only, `scripts/grave-app-grants.sql`) lewat PgBouncer `:6432` (`prepare=false`), grants diulang saat migrasi; `pg_hba.conf` mengizinkan `grave`/`grave_app` dari `172.16.0.0/12` |
| Redis | `db-redis:6379/6` (DB 0 legacy, 1 gateway, 2 Kiosa, 3 NA, 4–5 Healix) |
| Deploy SSH | kunci `/tmp/infra-compose.lock`, login GHCR dengan token job, tag `:previous`, `compose pull api web`, migrasi + seed via container one-off image `grave-api` (`--network db-net --env-file grave-api.env --env-file grave.deploy.env`), `up -d --no-deps api web worker tailscale`, health check `/api/health/ready` dan `/masuk`, cek `worker` running, `docker logout` |

Seed di produksi hanya mengisi data master (situs, 4 akun, tipe kavling, 4 klaster x 2 blok x 20 kavling); data contoh transaksi dilewati kecuali `SEED_DEMO_DATA=true` di `grave.deploy.env`.

Environment (`apps/api`; produksi di `/opt/infra/env/grave-api.env`):

| Variabel | Contoh | Keterangan |
|---|---|---|
| `NODE_ENV` | `production` | mode aplikasi |
| `PORT` | `4788` | port API |
| `DATABASE_URL` | `postgresql://grave_app:***@pgbouncer:6432/grave?prepare=false` | runtime lewat PgBouncer; wajib `prepare=false` |
| `DATABASE_MIGRATE_URL` | `postgresql://grave:***@postgres:5432/grave` | hanya untuk migrate/seed/reset (koneksi owner langsung); runtime API/worker tidak memerlukannya |
| `DATABASE_APP_ROLE` | `grave_app` (produksi) / `pusara_app` (lokal) | role yang diberi grant setelah migrasi |
| `TWO_FACTOR_KEY` | string acak ≥32 karakter | enkripsi secret TOTP dan recovery codes; wajib di produksi |
| `REDIS_URL` | `redis://:***@db-redis:6379/6` | sesi, challenge 2FA, rate limit, cache, antrean |
| `SESSION_COOKIE_NAME` | `psr_session` | nama cookie |
| `CORS_ORIGINS` | `https://grave-admin.tail37d551.ts.net` | origin yang diizinkan (dipisah koma) |
| `DEFAULT_SITE_CODE` | `TPS` | lokasi aktif R1 |
| `APP_TIMEZONE` | `Asia/Makassar` | fallback zona waktu |
| `RATE_LIMIT_DISABLED` | `false` | hanya test, dilarang di produksi |
| `DB_POOL_SIZE` | `8` | ukuran pool postgres.js runtime |
| `QUEUE_NAME` | `pusara-billing` | nama antrean BullMQ |
| `SWEEP_INTERVAL_MINUTES` | `15` | interval sapuan billing (menit, minimal 1) |
| `REDIS_KEY_PREFIX` | `psr:` | prefix kunci Redis (opsional) |
| `SEED_DEMO_DATA` | `false` | hanya dibaca proses seed; `true` mengisi data contoh |

Variabel web (`apps/web`, produksi di env compose `stacks/grave.yml`): `HOST=0.0.0.0`, `PORT=3000`, `ORIGIN=https://grave-admin.tail37d551.ts.net`, `PROTOCOL_HEADER=x-forwarded-proto`, `HOST_HEADER=host`, `ADDRESS_HEADER=x-forwarded-for`, `XFF_DEPTH=1`, `API_URL=http://grave-api:4788`.

Di produksi (`NODE_ENV=production`), `env.ts` menolak start jika `DATABASE_URL` tidak memuat `?prepare=false`, `TWO_FACTOR_KEY` kurang dari 32 karakter, atau `RATE_LIMIT_DISABLED=true`. `DATABASE_MIGRATE_URL` hanya diwajibkan pada proses migrate/seed/reset.

Contoh lokal tetap tersedia di `docker-compose.yml` root dan `.env.example` (postgres, pgbouncer, redis, migrate, api, worker, web; hanya `web` yang dipublikasikan ke host).

### 13.3 Alur rilis database

1. Tambahkan file SQL baru bernomor urut di `apps/api/migrations/` (jangan mengubah migrasi yang sudah diterapkan).
2. Jalankan `bun run db:migrate` dengan koneksi owner (`DATABASE_MIGRATE_URL`); grant role aplikasi dijalankan otomatis bila `DATABASE_APP_ROLE` diisi.
3. Jalankan `bun run db:seed` idempoten untuk data referensi (data contoh hanya di non-produksi atau `SEED_DEMO_DATA=true`).
4. Deploy API, worker, lalu web (otomatis lewat workflow `deploy.yml`).
5. Cek `GET /api/health/ready` hingga `{"status":"ready","checks":{"database":true,"redis":true}}`.

## 14. Rencana Pengujian dan Kriteria Penerimaan

### 14.1 Test otomatis (integration API)

`bun run test` menjalankan 46 test di `apps/api/tests/api.test.ts` dengan preload `tests/setup.ts`: database `pusara_test` melalui PgBouncer dan Redis nyata, `RATE_LIMIT_DISABLED=true`, `TWO_FACTOR_KEY` khusus test. Grup `describe`:

1. `auth & sesi` (6 test) — kredensial salah 401 generik; login owner mengatur cookie `HttpOnly` `SameSite=Lax`; token palsu ditolak 401; endpoint tak dikenal 404 berformat konsisten; logout mencabut sesi; JSON rusak 400 `INVALID_JSON`.
2. `publik & permintaan booking` (4 test) — `GET /public/site` memakai cache dan memuat ringkasan ketersediaan (2 tipe aktif, 141 kavling tersedia); `GET /public/plots` hanya kavling tersedia; permintaan publik tersimpan, kavling terjual ditolak; `GET /reference`.
3. `status tampilan petak (derived dari pembayaran)` (4 test) — seed 4 klaster x 2 blok x 20 kavling = 160 kavling, tiap blok seragam satu tipe (Blok A Medium 120 x 200 Rp 7.500.000, Blok B Large 150 x 200 Rp 9.000.000); hitungan derived (tersedia 141, dipesan 4, proses pembayaran 4, lunas 7, diblokir 4) dan filter `state`; petak proses pembayaran, dipesan, lunas, overdue, cicilan aktif, dan diblokir dibedakan dari data nyata; detail kavling memuat ringkasan pembayaran order dan daftar invoice.
4. `klaster, blok, tipe, dan kavling` (5 test) — validasi kode, duplikat, RBAC; batch kavling menghormati kapasitas blok dan kode berurutan; blokir, buka blokir, ganti tipe; blok/klaster berisi kavling tidak dapat dihapus; tipe dipakai tidak dapat dihapus tetapi dapat dinonaktifkan.
5. `pelanggan` (4 test) — tambah pelanggan dengan kontak darurat dan validasi hierarki wilayah; finance tidak dapat menambah; ubah, arsipkan, pulihkan; pelanggan dengan pesanan aktif tidak dapat diarsipkan.
6. `pemesanan kavling` (3 test) — pesanan penuh: `Idempotency-Key` wajib, replay konsisten, konflik dan kavling terpakai ditolak; cicilan: DP minimum, batas DP, tenor tervalidasi, pembulatan angsuran terakhir; pesanan dengan pelanggan baru dibuat sekaligus.
7. `pembayaran, verifikasi, dan void` (5 test) — tagihan penuh: parsial dan overpayment ditolak, manajer hanya mencatat `pending`, finance mengonfirmasi; cicilan: DP penuh, angsuran parsial, overpayment memperhitungkan pending, lalu pelunasan; void pembayaran mengembalikan status tagihan dan pesanan; void tagihan (ditolak bila ada pembayaran `confirmed`); pembatalan pesanan (alasan wajib, pesanan berbayar ditolak `PAYMENT_EXISTS`, booking tanpa bayaran mengembalikan kavling).
8. `permintaan booking & konversi` (1 test) — status permintaan dapat diubah dan dikonversi menjadi pesanan.
9. `sapuan billing (worker job)` (2 test) — booking lewat batas waktu menjadi `expired` dan kavling kembali tersedia; invoice lewat jatuh tempo menjadi `overdue`, agreement dan jadwal ikut diperbarui, sapuan idempoten.
10. `pengguna, pengaturan, laporan, dan audit` (5 test) — manajemen pengguna menghormati peran dan proteksi akun; profil lokasi: manajer hanya baca, owner mengubah dengan validasi; dashboard merangkum metrik; laporan ringkasan dan ekspor CSV; audit log hanya untuk peran keuangan dan developer.
11. `pengaturan akun & two-factor authentication` (7 test) — profil akun dibaca/diubah tanpa membocorkan rahasia; ganti password memverifikasi password saat ini dan mencabut sesi lain; setup 2FA memerlukan password dan menghasilkan QR SVG; enable 2FA memverifikasi kode 6 digit dan menghasilkan 8 recovery codes; login meminta verifikasi 2FA, menolak replay, dan menerima recovery code; recovery codes dapat dibuat ulang dan 2FA dapat dinonaktifkan dengan password.

### 14.2 Verifikasi manual, worker, dan QA browser

- **Health**: `GET /api/health/ready` melaporkan `{"status":"ready","checks":{"database":true,"redis":true}}`. Setelah infrastruktur di-restart, beri waktu 2–3 detik agar koneksi Redis API pulih.
- **Worker BullMQ**: `bun run dev:worker` mendaftarkan scheduler `billing-sweep-schedule` dan menjalankan satu job sapuan saat start; `bun run job:sweep` menjalankan sapuan manual. Hasil verifikasi worker dicatat di `README.md`.
- **QA Playwright (Chromium)**: rute admin dan pengaturan situs (developer dan Manajer) pada desktop 1440px dan mobile 390px - 0 error console, 0 overflow horizontal. QA Settings personal `settings_qa.py`: 49/50 cek lulus (satu-satunya FAIL adalah assertion console error dari tes negatif password salah yang disengaja): tabs, setup QR + setup key, enable 6 digit, 8 recovery codes, regenerate, disable, Appearance Light/Dark/System tersimpan dan diterapkan sebelum render, `user dropdown`, `Log out`.
- **QA resolusi & peta kavling vertikal (Playwright)**: 390/390 cek lulus pada 1920×1080, 1920×1200, 2560×1440, 2560×1600, 3840×2160, 3840×2400, 1440×900, dan 390×844 - rute admin dan `/masuk` tanpa overflow horizontal, root font 16px (FHD) / 21.33px (2K/QHD) / 32px (4K/UHD), `sidebar` collapsed 4.75rem, `user dropdown` dan dialog kavling di dalam viewport, peta kavling 2 baris x 10 kartu vertikal tanpa label baris/kolom, tiap blok seragam satu tipe, blok A/B sejajar di desktop, 0 error console. Canvas `design/canvas.html` via `file://`: 46/46 cek lulus pada 1440px dan 390px untuk mockup kavling vertikal.
- **Canvas `design/canvas.html`**: diuji Playwright lewat `file://` pada 1440px dan 390px — 85 cek PASS, 0 gagal, 0 console/page error: 6 tab, arsitektur, 7 skenario alur, simulator DP/tenor, 20 entitas ERD, 6 layar UI (dashboard, kavling, pesanan, tagihan, pengaturan, settings; semuanya ber-tag Tailscale), tab Settings, navigasi keyboard.
- **Skrip infrastruktur**: `scripts/dev-up.ps1` / `dev-down.ps1` diuji siklus stop → start; `/api/health/ready` kembali `ready`.

### 14.3 Checklist end-to-end web untuk rilis

- Login (termasuk langkah verifikasi 2FA), dashboard, peta kavling, tambah kavling, buat pelanggan, buat pesanan cicilan, catat pembayaran, konfirmasi pembayaran, lihat laporan, ekspor CSV, Settings personal (Profile, Password, Two-Factor Auth, Appearance), logout.
- Akses admin hanya lewat `https://grave-admin.tail37d551.ts.net` (tailnet); API publik `https://api.grave.web.id/api/health/ready` siap; `grave.web.id` tanpa A record.
- Tidak ada error console di halaman yang diuji; tidak ada overflow horizontal pada 390px, 1440px, dan keenam resolusi desktop wajib 1920×1080 sampai 3840×2400 (diuji).
- `bun run typecheck` (tsc API bersih + svelte-check 0 error) dan `bun run build` berhasil.

### 14.4 Kriteria penerimaan R1

R1 dinyatakan diterima jika seluruh integration test lulus, alur end-to-end utama lulus di browser, build produksi berhasil, dan tidak ada data keuangan yang dapat dihapus permanen melalui API.

## 15. Roadmap

### R1 (rilis ini)

Seluruh cakupan pada bagian 3.3, API, web admin (via Tailscale, tanpa frontend customer), worker, test, Settings personal + 2FA, deployment produksi GHCR + EC2 + Caddy API publik dan contoh Docker Compose lokal.

### R2

- Pembayaran online melalui payment gateway (Duitku sebagai gateway utama, mengikuti keputusan Kiosa) dengan rekonsiliasi otomatis dan idempotency webhook.
- Notifikasi WhatsApp dan email transaksional untuk permintaan, konfirmasi pembayaran, pengingat jatuh tempo, dan kuitansi.
- Refund otomatis dan jurnal akuntansi double-entry.
- Unggah dokumen privat (KTP, bukti transfer, akta) dengan stream terautentikasi.
- Kapasitas pemakaman keluarga, pemindahan, dan perubahan data almarhum dengan adendum.
- Multi-lokasi aktif dalam satu UI dan laporan konsolidasi.
- Template kontrak dan kuitansi PDF, tanda tangan digital.

### R3

- Portal pelanggan untuk melihat pesanan, jadwal angsuran, dan kuitansi.
- Peta denah geografis, QR code penanda kavling, dan aplikasi lapangan.
- Kampanye pengingat perawatan tahunan dan layanan tambahan (bunga, pembersihan, acara).

## 16. Risiko dan Mitigasi

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Pembayaran ganda akibat klik ulang | Saldo dan status salah | Idempotency key, validasi sisa di bawah row lock, resume pembayaran duplikat |
| Dua staf memesan kavling sama | Sengketa pelanggan | Row lock kavling, partial unique index, pesan 409 jelas |
| Kesalahan nominal pembayaran | Piutang tidak akurat | Partial hanya untuk angsuran, overpayment ditolak, koreksi melalui void beralasan dan audit |
| PgBouncer transaction pooling dan prepared statement | Error protokol | `prepare: false`, tanpa session state, tes integration melalui PgBouncer |
| Data pribadi bocor lewat endpoint publik | Masalah privasi | DTO publik terpisah, tidak ada field pelanggan atau nominal, rate limit |
| Worker mati | Tagihan tidak ditandai overdue | Sapuan idempoten, endpoint readiness, monitoring worker, sapuan dapat dijalankan manual |
| Ketergantungan pada satu akun developer | Operasional macet | Owner dapat mengelola pengguna non-developer; developer dapat ditambah lewat migrasi darurat terdokumentasi |

## 17. Keputusan Default dan Pertanyaan Terbuka

Default R1 yang dapat diubah saat onboarding:

1. Nama produk dan lokasi contoh: Pusara, Taman Pusara Sejahtera Makassar.
2. Zona waktu: `Asia/Makassar`.
3. Jatuh tempo invoice penuh dan DP: 3 hari kalender.
4. DP minimal 10% dibulatkan ke atas ke kelipatan 1.000 rupiah.
5. Tenor 1 sampai 36 bulan, tanpa bunga dan tanpa denda otomatis.
6. Kapasitas blok default 20 kavling (2 baris x 10 kavling).
7. Satu kavling satu pemakaman di R1.

Pertanyaan untuk pemilik bisnis sebelum produksi:

- Nama badan usaha, alamat resmi, nomor telepon, email, dan rekening bank resmi.
- Kebijakan NIK wajib atau opsional pada saat pesanan dibuat.
- Kebijakan pembatalan dan refund di luar sistem (persentase, tenggat, siapa yang menyetujui).
- Apakah harga dapat berbeda per klaster atau hanya per tipe kavling.
- Kebutuhan dokumen cetak (kontrak, kuitansi, surat pemakaman) dan format nomornya.

## 18. Traceability Referensi ke Pusara

| Referensi `F:\Herd\grave` | Pusara | Perubahan |
|---|---|---|
| `grave_sites`, `grave_site_banks` | `sites`, `site_bank_accounts` | Zona waktu, kode situs, rekening dengan penanda utama |
| `grave_clusters` | `clusters` | Kode klaster unik per situs, urutan per situs |
| `grave_blocks`, `grave_block_limits` | `blocks` | Kapasitas menjadi kolom blok dan benar-benar ditegakkan |
| `grave_types` | `plot_types` | Wajib `site_id`, `is_active`, tidak dapat dihapus saat dipakai |
| `graves` | `plots` | Kode stabil, status `blocked`, row lock, partial unique order |
| `customers`, `emergency_contacts` | `customers`, `emergency_contacts` | Tanpa password, kode pelanggan, arsip, telepon tidak unik |
| `orders`, `order_items` | `orders` | Satu pesanan satu kavling, snapshot harga, skema pembayaran, idempotency |
| `payment_agreements`, `installment_schedules` | sama | Status dihitung dari ledger, `final_installment_amount`, `amount_paid` |
| `invoices`, `invoice_payments` | `invoices`, `payments` | Status `partially_paid`, void, reject, alasan, idempotency, rekalkulasi |
| `users`, Spatie roles | `users` dengan peran tetap | Empat peran, aturan eskalasi, sesi Redis |
| `user_signs` | tidak dipakai di R1 | Tanda tangan digital masuk R2 |
| Tidak ada | `booking_requests`, `burials`, `audit_logs`, `code_sequences` | Kanal permintaan via API publik, catatan pemakaman, audit, nomor urut |
| Tidak ada | `user_two_factor_settings`, `user_recovery_codes` | 2FA per pengguna (TOTP terenkripsi + 8 recovery codes) |

## 19. Glosarium

- **Kavling**: unit lahan pemakaman yang dijual, dikenal sebagai `plot` di kode.
- **Klaster**: area tematik di dalam lokasi, berisi beberapa blok.
- **Blok**: kelompok kavling berurutan di dalam klaster.
- **Pesanan**: komitmen pembelian satu kavling oleh satu pelanggan.
- **Agreement**: perjanjian cicilan untuk pesanan dengan skema `installment`.
- **Invoice**: tagihan atas pesanan, DP, atau angsuran.
- **Pembayaran**: catatan dana masuk untuk satu invoice.
- **Void**: pembatalan dokumen atau pembayaran tanpa menghapus baris.
- **Sapuan billing**: job berkala yang menandai overdue dan mengkedaluwarsakan booking.
- **PgBouncer transaction pooling**: pooler yang memakai ulang koneksi server per transaksi; aplikasi wajib `prepare=false`.
