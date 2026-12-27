export type Role = "developer" | "owner" | "manager" | "finance";

const numberFormat = new Intl.NumberFormat("id-ID");

export function formatMoney(value: number | string | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const num = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(num)) return "—";
  const sign = num < 0 ? "−" : "";
  return `${sign}Rp ${numberFormat.format(Math.abs(Math.trunc(num)))}`;
}

export function formatCompactMoney(value: number | null | undefined): string {
  const num = value ?? 0;
  if (num >= 1_000_000_000) return `Rp ${(num / 1_000_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} M`;
  if (num >= 1_000_000) return `Rp ${(num / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} jt`;
  if (num >= 1_000) return `Rp ${(num / 1_000).toLocaleString("id-ID", { maximumFractionDigits: 0 })} rb`;
  return `Rp ${numberFormat.format(num)}`;
}

export function formatNumber(value: number | null | undefined): string {
  return numberFormat.format(value ?? 0);
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const dateFormatter = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
// Timestamp ditampilkan mengikuti timezone perangkat/browser klien (bukan timezone server).
const timestampDateFormatter = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const dateTimeFormatter = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function parse(value: string | Date | null | undefined): { date: Date; dateOnly: boolean } | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : { date: value, dateOnly: false };
  if (DATE_ONLY.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return { date: new Date(Date.UTC(y, m - 1, d, 12)), dateOnly: true };
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : { date, dateOnly: false };
}

export function formatDate(value: string | Date | null | undefined): string {
  const parsed = parse(value);
  if (!parsed) return "—";
  return (parsed.dateOnly ? dateFormatter : timestampDateFormatter).format(parsed.date);
}

export function formatDateTime(value: string | Date | null | undefined): string {
  const parsed = parse(value);
  if (!parsed) return "—";
  if (parsed.dateOnly) return dateFormatter.format(parsed.date);
  return dateTimeFormatter.format(parsed.date).replace(".", ":");
}

export function formatInputDate(value: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
}

export function formatLongDate(value: string = formatInputDate()): string {
  const parsed = parse(value);
  if (!parsed) return value;
  return new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(parsed.date);
}

export function addDaysToDateString(value: string, days: number): string {
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days, 12));
  return date.toISOString().slice(0, 10);
}

export function relativeDays(value: string | Date | null | undefined): string {
  const parsed = parse(value);
  if (!parsed) return "";
  const diffMs = Date.now() - parsed.date.getTime();
  const days = Math.floor(diffMs / 86_400_000);
  if (days <= 0) return "Hari ini";
  if (days === 1) return "Kemarin";
  if (days < 30) return `${days} hari lalu`;
  const months = Math.floor(days / 30);
  return `${months} bulan lalu`;
}

export const PLOT_STATUS: Record<string, string> = {
  available: "Tersedia",
  reserved: "Dipesan",
  sold: "Terjual",
  blocked: "Diblokir",
};

/** Status tampilan petak: turunan dari status kavling + pembayaran order aktif. */
export const PLOT_DISPLAY_STATUS: Record<string, string> = {
  available: "Tersedia",
  reserved: "Dipesan",
  payment: "Proses Pembayaran",
  paid: "Lunas",
  blocked: "Diblokir",
};

export const PLOT_BILLING_STATE: Record<string, string> = {
  paid: "Lunas",
  payment: "Proses Pembayaran",
  partial: "Dibayar sebagian",
  unpaid: "Belum dibayar",
};

export const ORDER_STATUS: Record<string, string> = {
  booking: "Booking",
  active: "Aktif",
  completed: "Selesai",
  cancelled: "Dibatalkan",
  expired: "Kedaluwarsa",
};

export const INVOICE_STATUS: Record<string, string> = {
  issued: "Terbit",
  partially_paid: "Dibayar sebagian",
  paid: "Lunas",
  overdue: "Lewat tempo",
  void: "Void",
};

export const PAYMENT_STATUS: Record<string, string> = {
  pending: "Menunggu",
  confirmed: "Terkonfirmasi",
  rejected: "Ditolak",
  voided: "Void",
};

export const REQUEST_STATUS: Record<string, string> = {
  new: "Baru",
  contacted: "Dihubungi",
  closed: "Ditutup",
  converted: "Dikonversi",
};

export const ROLE_LABEL: Record<string, string> = {
  developer: "Developer",
  owner: "Owner",
  manager: "Manajer",
  finance: "Keuangan",
};

export const SCHEME_LABEL: Record<string, string> = {
  full: "Penuh",
  installment: "Cicilan",
};

export const INVOICE_KIND_LABEL: Record<string, string> = {
  full: "Penuh",
  down_payment: "Uang muka",
  installment: "Angsuran",
};

export const TONES: Record<string, Record<string, string>> = {
  plot: { available: "green", reserved: "brass", sold: "sage", blocked: "muted" },
  plotDisplay: { available: "green", reserved: "brass", payment: "sky", paid: "sage", blocked: "muted" },
  order: { booking: "brass", active: "sky", completed: "green", cancelled: "muted", expired: "red" },
  invoice: { issued: "sky", partially_paid: "brass", paid: "green", overdue: "red", void: "muted" },
  payment: { pending: "brass", confirmed: "green", rejected: "red", voided: "muted" },
  request: { new: "brass", contacted: "sky", closed: "muted", converted: "green" },
  role: { developer: "ink", owner: "green", manager: "sky", finance: "brass" },
};

export const LABELS: Record<string, Record<string, string>> = {
  plot: PLOT_STATUS,
  plotDisplay: PLOT_DISPLAY_STATUS,
  order: ORDER_STATUS,
  invoice: INVOICE_STATUS,
  payment: PAYMENT_STATUS,
  request: REQUEST_STATUS,
  role: ROLE_LABEL,
};

export const ROLE_DESCRIPTION: Record<string, string> = {
  developer: "Akses teknis penuh, termasuk mengelola akun owner dan developer.",
  owner: "Pemilik lokasi. Mengelola profil, pengguna operasional, dan melihat seluruh laporan.",
  manager: "Operasional harian: kavling, pelanggan, pesanan, dan mencatat pembayaran untuk diverifikasi.",
  finance: "Verifikasi pembayaran, void, laporan keuangan, dan audit.",
};

export function roleLabel(role: string): string {
  return ROLE_LABEL[role] ?? role;
}

export function canOperate(role: string): boolean {
  return role === "developer" || role === "owner" || role === "manager";
}

export function canFinance(role: string): boolean {
  return role === "developer" || role === "owner" || role === "finance";
}

export function canAdmin(role: string): boolean {
  return role === "developer" || role === "owner";
}
