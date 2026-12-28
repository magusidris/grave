# DESIGN.md — Sistem Desain Pusara

Arah visual: **tenang, hangat, dan tertata** seperti buku akta taman yang dirawat baik. Permukaan gading, tinta hijau tua, aksen tanah panggang. Tidak ada gradien dekoratif, tidak ada ilustrasi berlebihan, tidak ada emoji.

Canvas interaktif yang merangkum arsitektur, alur bisnis, ERD, dan contoh layar: [`design/canvas.html`](design/canvas.html) (buka langsung di browser, tanpa server).

## 1. Prinsip

1. **Data dulu, dekorasi belakangan.** Setiap layar menjawab satu pertanyaan kerja: kavling mana yang tersedia, pesanan mana yang perlu ditindaklanjuti, tagihan mana yang harus diverifikasi.
2. **Satu aksi utama per layar.** Tombol primer memakai hijau hutan; aksi destruktif memakai tanah liat; sisanya sekunder atau tenang.
3. **Gading bukan putih.** Latar `#F7F4EE` mengurangi kelelahan mata; kartu `#FFFDF9` memisahkan konten tanpa garis tebal.
4. **Motif peta kavling.** Empat petak 2×2 (tiga gading, satu panggang) menjadi tanda visual Pusara: logo, penanda kavling, dan pola latar tipis.
5. **Angka selalu rata kanan** dengan `font-variant-numeric: tabular-nums`; rupiah memakai format `Rp 12.500.000`.
6. **Tema mengikuti perangkat.** `Appearance` di `/app/settings` menyediakan `Light`, `Dark`, dan `System` (default `System`); pilihan disimpan di `localStorage` (`psr-theme`) lewat `$lib/theme.svelte.ts` dan diterapkan sebelum render pertama oleh skrip inline di `app.html` (`data-theme` pada `<html>`). Tema terang tetap tampilan utama; token dark ada di `:root[data-theme="dark"]` pada `app.css`.
7. **Gerak seperlunya.** `page transition` fade + geser pendek 120–200ms; `hover state`, `dropdown`, `modal`, dan `tooltip` memakai transisi singkat; `prefers-reduced-motion: reduce` menonaktifkan animasi.

## 2. Token

Sumber tunggal: `apps/web/src/app.css` (`@theme` Tailwind CSS 4). Jangan menulis nilai warna baru di komponen.

| Token | Nilai | Pemakaian |
|---|---|---|
| `--color-ivory` | `#F7F4EE` | Latar halaman |
| `--color-paper` | `#FFFDF9` | Kartu, panel, modal, permukaan terangkat |
| `--color-ink` | `#1C2A24` | Teks utama |
| `--color-muted` | `#5C6A63` | Teks sekunder, label, hint |
| `--color-line` | `#E4DED2` | Garis pemisah, border input dan kartu |
| `--color-soft` | `#EFEADF` | Latar hover, badge netral |
| `--color-forest` | `#1F4D3D` | Primer: tombol utama, nav aktif, status lunas |
| `--color-forest-dark` | `#163A2D` | Hover primer, panel merek di halaman masuk |
| `--color-forest-soft` | `#E3EDE7` | Latar badge hijau, ikon lembut |
| `--color-brass` | `#A45F22` | Aksen: fokus, penanda, badge booking |
| `--color-brass-dark` | `#854B17` | Teks di atas `brass-soft` |
| `--color-brass-soft` | `#F6E8D7` | Latar badge kuning tanah |
| `--color-clay` | `#9B3B2E` | Bahaya, overdue, void, tolak |
| `--color-clay-dark` | `#7C2C21` | Hover bahaya |
| `--color-clay-soft` | `#F8E3DE` | Latar banner error dan badge merah |
| `--color-sky-soft` / `--color-sky-ink` | `#E3EAF4` / `#2C4A70` | Badge peran manajer, info netral |
| `--color-sage-ink` | `#2E6A53` | Badge peran khusus |
| `--color-on-forest` | `#FFFDF9` | Teks/ikon di atas permukaan `forest` (menyesuaikan di dark) |

Mode gelap menimpa token yang sama di `:root[data-theme="dark"]` (gading `#101612`, permukaan `#17201B`, tinta `#E8EFE9`, primer `#43A887`, aksen `#D18C48`, dan seterusnya). Komponen tidak boleh menulis warna di luar token agar kedua tema konsisten.

Tipografi:

- **Judul**: Fraunces (serif variabel), weight 500–700, `letter-spacing: -0.012em`. Dipakai untuk `h1`–`h4`, angka besar di kartu ringkasan, dan nama di panel.
- **Isi**: Manrope (sans), weight 400–800. Body 14–16px, teks kecil 12–13px.
- **Label mikro**: 11px, extrabold, huruf kapital, `tracking-wider`, warna `muted` (kelas `.eyebrow` di halaman, `thead th` di tabel).
- Font dimuat di `app.html` dari Google Fonts (Fraunces + Manrope) dengan fallback sistem.

Bentuk dan bayangan:

- Radius: input dan tombol `rounded-lg` (8px), kartu `rounded-xl` (12px), modal `rounded-2xl` (16px), badge `rounded-full`.
- Bayangan tunggal `--shadow-float` khusus dialog dan menu mengambang.
- Target sentuh minimal 44px (`min-h-11`) untuk tombol, tautan nav, dan input di mobile.

## 3. Komponen

Kelas komponen ada di `apps/web/src/app.css`; komponen Svelte ada di `apps/web/src/lib/components/`.

| Komponen | Berkas / kelas | Catatan |
|---|---|---|
| Tombol | `.btn` + `.btn-primary`, `.btn-secondary`, `.btn-brass`, `.btn-ghost`, `.btn-danger`, `.btn-quiet-danger`, `.btn-quiet-forest`, `.btn-sm` | Selalu `type="button"` kecuali submit form |
| Tautan | `.link`, `.link-quiet` | Tautan dalam teks |
| Panel | `.panel`, `.panel-head`, `.panel-title`, `.panel-body`, `.panel-pad` | Kartu standar dengan kepala berjudul |
| Tabel | `.table-shell`, `.table-scroll`, `table.data.responsive`, `.cell-block`, `.num` | Di bawah 768px menjadi kartu bertumpuk memakai `data-label` |
| Badge | `.badge` + `.badge-green/brass/ink/muted/sky/red/sage`, `.badge-plain` | `StatusBadge.svelte` memetakan status domain ke badge |
| Formulir | `.label`, `.input`, `.select`, `.textarea`, `.checkbox`, `.field-error`, `.hint`, `.input-invalid` | Validasi klien ringan + error per field dari API (`ApiError.errors`) |
| Dialog | `.modal` (`<dialog>` native) via `Modal.svelte` | Tutup lewat backdrop, tombol X (`aria-label="Close"`), atau Escape; konten hanya dirender saat `open` |
| Toast | `Toaster.svelte` + `$lib/toast.svelte.ts` | `toastSuccess`, `toastError`, `toastInfo`; tanpa `alert/confirm/prompt` |
| Keadaan kosong | `EmptyState.svelte` | Ikon, judul serif, satu kalimat penjelas, satu aksi |
| Ikon | `Icon.svelte` + `$lib/icons.ts` | Registri tunggal `ICONS` (viewBox 24, garis 1.8) |
| Merek | `Logo.svelte` | Empat petak 2×2 + wordmark Fraunces |
| Sidebar & topbar | `app/+layout.svelte` | `sidebar toggle` di `topbar` dekat `breadcrumb` (`Collapse sidebar`/`Expand sidebar`); kartu user di bawah sidebar membuka `user dropdown` (tertutup default, terbuka ke atas) berisi identitas, `Settings`, `Log out` |
| Tabs | `role="tablist"` + `.tabs` | Dipakai `/app/settings` (`Profile`, `Password`, `Two-Factor Auth`, `Appearance`) dan tab pengaturan situs; state tab di query URL |
| Tooltip | atribut `data-tooltip` di `app.css` | Muncul saat `hover` dan `focus-visible`, transisi singkat |
| Transisi halaman | `.page-enter`, `.route-slide` di `app.css` | Fade + geser pendek 120–200ms; hormati `prefers-reduced-motion` |

Aturan modal:

- `open` mengendalikan `<dialog>` lewat `$effect` (`showModal()`), body dikunci saat terbuka.
- Form berada di dalam body modal; tombol aksi di kanan bawah, tersusun kolom terbalik di mobile (`flex-col-reverse`).
- State form di-reset di fungsi pembuka, bukan di `$effect`.
- Escape memanggil `onclose` (dibatalkan bila proses simpan sedang berjalan).

## 4. Status dan Warna Domain

| Domain | Nilai | Badge |
|---|---|---|
| Kavling (DB) | `available` | hijau |
| | `reserved` | kuning tanah |
| | `sold` | hijau tua (sage) |
| | `blocked` | netral |
| Petak (tampilan derived) | `available` — Tersedia | hijau |
| | `reserved` — Dipesan | kuning tanah |
| | `payment` — Proses Pembayaran | biru (`sky-soft` / `sky-ink`) |
| | `paid` — Lunas | hijau tua (sage) |
| | `blocked` — Diblokir | netral bergaris |
| Pesanan | `booking`, `active` | kuning tanah / biru |
| | `completed` | hijau |
| | `cancelled`, `expired` | merah / netral |
| Tagihan | `issued` | biru |
| | `partially_paid` | kuning tanah |
| | `paid` | hijau |
| | `overdue` | merah |
| | `void` | netral |
| Pembayaran | `pending` | kuning tanah |
| | `confirmed` | hijau |
| | `rejected`, `voided` (label UI "Void") | merah / netral |
| Permintaan | `new` | kuning tanah |
| | `contacted` | biru |
| | `closed` | netral |
| | `converted` | hijau |
| Peran | `developer` | tinta |
| | `owner` | hijau |
| | `manager` | biru |
| | `finance` | kuning tanah |

Label dan pemetaan warna ada di `$lib/format.ts` (`LABELS`, `TONES`, `StatusBadge.svelte`). Jangan menduplikasi peta label di halaman.

## 5. Inventaris Layar

Tidak ada frontend untuk customer. Web admin hanya diakses lewat Tailscale (`grave-admin`); `/` redirect 307 ke `/app`.

| Rute | Isi |
|---|---|
| `/masuk` | Login staf; panel merek hijau tua di desktop; langkah verifikasi 6 digit / recovery code bila 2FA aktif; tombol isi akun demo hanya di mode pengembangan |

### Area kerja (`/app`, wajib sesi)

| Rute | Isi |
|---|---|
| `/app` | Dashboard: ringkasan kavling, pesanan aktif, piutang, tagihan jatuh tempo, aktivitas terbaru |
| `/app/kavling` | Peta kavling per klaster/blok (2 baris x 10 kartu vertikal 3:5 tanpa label baris/kolom, dibaca kiri ke kanan lalu atas ke bawah; Blok A Medium 001–020, Blok B Large 001–020; blok A dan B sejajar pada `xl`), kartu ringkasan dan tab status tampilan (Tersedia, Dipesan, Proses Pembayaran, Lunas, Diblokir), filter, tambah kavling batch, blokir/buka, ubah tipe; modal detail memuat ringkasan pembayaran, pembayaran pending, daftar invoice, dan riwayat pesanan |
| `/app/tipe-kavling` | Daftar tipe kavling (nama, harga, ukuran, status aktif), tambah/ubah, nonaktifkan |
| `/app/pelanggan` | Daftar pelanggan (aktif/arsip), pencarian; `/baru` formulir pelanggan lengkap dengan kontak darurat; `/[id]` detail, ubah, arsipkan |
| `/app/pemesanan` | Tab **Pesanan** (filter status, cari) dan **Permintaan publik** (ubah status jadi `contacted` atau `closed`; `converted` terisi otomatis saat permintaan dikonversi menjadi pesanan) |
| `/app/pemesanan/baru` | Pilih kavling tersedia, pelanggan terdaftar atau baru, skema penuh/cicilan dengan simulasi DP minimal 10% kelipatan Rp 1.000 dan tenor 1–36 bulan, lalu buat pesanan (`Idempotency-Key`) |
| `/app/pemesanan/[id]` | Detail pesanan, perjanjian pembayaran & jadwal angsuran, daftar tagihan, ledger pembayaran, posisi pembayaran, batalkan pesanan dengan alasan |
| `/app/tagihan` | Daftar tagihan; filter status, rentang jatuh tempo, cari |
| `/app/tagihan/[id]` | Detail tagihan, ledger pembayaran, panel posisi (sisa, pending, dapat dicatat), rekening tujuan; catat pembayaran, konfirmasi, tolak, void (sesuai peran) |
| `/app/laporan` | Periode laporan (preset + rentang kustom), kartu penerimaan/piutang, penerimaan per metode, umur piutang, pesanan baru per klaster & tipe, ekspor CSV tagihan/pembayaran |
| `/app/pengaturan` | Pengaturan situs. Tab **Lokasi & rekening** (ubah hanya owner/developer), **Klaster & blok** (ubah untuk developer/owner/manager; finance hanya baca), **Pengguna** (hanya owner/developer), **Referensi & audit** (audit hanya finance/owner/developer; tab lain "Data referensi") |
| `/app/settings` | Settings personal. Tabs: **Profile** (ubah nama/email), **Password** (password saat ini + password baru; mencabut sesi lain), **Two-Factor Auth** (konfirmasi password → `Disabled` → `Enable 2FA` → modal QR + setup key dengan teks `or, enter the code manually` + tombol copy → verifikasi 6 digit → `Enabled` → kartu `2FA Recovery Codes`: `View Recovery Codes`/`Hide Recovery Codes`, `Regenerate Codes`, 8 kode → `Disable 2FA`), **Appearance** (`Light`, `Dark`, `System`) |

## 6. Pola Interaksi

- **Navigasi**: sidebar tetap di `lg` ke atas; di bawahnya drawer dari kiri dengan tombol menu di header. `sidebar toggle` berada di `topbar` dekat `breadcrumb`, bukan di bawah sidebar. Item aktif memakai latar `forest` dan penanda vertikal `brass`.
- **User dropdown**: kartu user di bagian bawah sidebar membuka `user dropdown` (tertutup default, terbuka ke atas) berisi identitas, `Settings`, dan `Log out`. Di mobile, buka drawer dulu untuk mencapainya.
- **Penamaan fungsi UI**: nama fungsi dan aksi memakai istilah Inggris asli (`Collapse sidebar`, `Expand sidebar`, `Settings`, `Log out`, `Close`, `View Recovery Codes`, `Regenerate Codes`, `Enable 2FA`, `Disable 2FA`); kalimat penjelas Bahasa Indonesia.
- **Tema**: pilihan di `Appearance` disimpan di perangkat dan diterapkan sebelum render pertama; tidak ada flash tema terang/gelap.
- **Tanggal & waktu**: ditampilkan mengikuti timezone perangkat klien; database dan server menyimpan UTC.
- **Filter yang membawa state ke URL**: kavling, pelanggan, pemesanan, tagihan, laporan, dan tab pengaturan memakai `history.replaceState` agar muat ulang mempertahankan saringan; tombol kembali tidak menumpuk riwayat.
- **Pemesanan & pembayaran memakai `Idempotency-Key`** per tanda tangan payload: kunci yang sama dipakai ulang saat coba lagi setelah gagal jaringan, kunci baru dibuat setelah payload berubah atau sukses.
- **Pembayaran**:
  - Invoice penuh dan DP harus dibayar tepat sebesar sisa; angsuran boleh sebagian (minimal Rp 1).
  - Tanggal bayar tidak boleh melewati hari ini (zona `Asia/Makassar`).
  - Manajer selalu mencatat sebagai `pending`; finance/owner/developer dapat memilih langsung `confirmed`.
  - Hanya finance/owner/developer yang melihat tombol konfirmasi, tolak, void.
- **Konfirmasi destruktif** selalu lewat modal dengan alasan minimal 3 karakter untuk tolak/void dan 5 karakter untuk pembatalan pesanan.
- **Error API**: `ApiError` di `$lib/api.ts` memetakan `errors[]` ke field (`errors[path]`), fallback pesan `message`, dan 401 memaksa redirect ke `/masuk?next=`.
- **Persetujuan sesi**: `hooks.server.ts` memuat `/auth/me`; pengguna tanpa sesi diarahkan ke `/masuk`. Seluruh halaman selain `/masuk` (dan proxy `/api`) butuh sesi; `/` redirect ke `/app`.

## 7. Aksesibilitas

- Kontras teks utama `#1C2A24` di atas `#F7F4EE` dan `#FFFDF9` melewati WCAG AA (di atas 12:1); teks `muted #5C6A63` di atas gading sekitar 5:1; teks putih di atas `forest #1F4D3D` sekitar 9:1.
- Fokus keyboard memakai outline `brass` 2px dengan offset 2px (`:focus-visible`).
- Semua kontrol memiliki `<label for>` atau `aria-label`; ikon dekoratif `aria-hidden`.
- Ikon tombol tanpa teks di tabel memakai `aria-label` yang menyebut nama objek.
- `prefers-reduced-motion` menonaktifkan animasi.
- Tabel responsif tetap dapat dibaca pembaca layar karena struktur tabel dipertahankan; `data-label` hanya untuk tata letak visual.

## 8. Responsif

- **Target resolusi desktop**: FHD 1920×1080, 1920×1200, 2K/QHD 2560×1440, 2560×1600, 4K/UHD 3840×2160, 3840×2400. Mobile 390px dan tablet tetap didukung.
- `app.css` menskalakan root `font-size` secara fluid di atas 1920px: `clamp(1rem, 0.8334vw, 2rem)` — 2560px menjadi 21.33px, 3840px menjadi 32px. Seluruh satuan `rem` (sidebar, tipografi, tabel, modal, tombol) ikut proporsional; konten utama dibatasi `max-w-7xl` agar tidak melebar berlebihan di 4K.
- Lebar/tinggi layout memakai satuan relatif (`rem`, `vw`, `dvh`, `min()`, `clamp()`); jangan memakai `px` tetap untuk sidebar, grid, atau modal. Sidebar collapsed memakai `w-19` (4.75rem) dan offset `lg:pl-19`.
- Breakpoint Tailwind mengikuti default: `sm` 40rem, `md` 48rem, `lg` 64rem, `xl` 80rem (di bawah 768px atau 48rem: tabel menjadi kartu, filter menjadi grid 1 kolom, tombol aksi menyusun penuh atau `flex-wrap`, sidebar menjadi drawer).
- Peta kavling: 1 blok adalah 2 baris × 10 kartu vertikal (rasio 3:5, nomor di atas, tipe di bawah) tanpa label baris/kolom; tiap blok seragam satu tipe (Blok A Medium 001–020, Blok B Large 001–020); blok A dan B tampil sejajar pada `xl`.
- Diuji tanpa overflow horizontal, teks terpotong, atau dialog keluar viewport pada 390px, 1440px, dan keenam resolusi desktop di atas untuk rute admin, Settings personal, `/masuk`, serta mockup `design/canvas.html` (lihat `README.md` bagian verifikasi).

## 9. Nada Tulisan

- Bahasa Indonesia ringkas, kata kerja konkret, sapaan netral ("Anda" hanya di halaman publik dan pesan).
- Hindari istilah Inggris yang dipaksakan terjemahannya; istilah teknis tetap dalam bentuk asli (invoice, ledger, idempotency, pending, void).
- Label status konsisten dengan `LABELS` di `$lib/format.ts`.
- Tidak memakai kata "anatomi", "lanskap", "signifikan", atau pembuka klise.
