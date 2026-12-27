export function formatRupiah(value: number | bigint | string): string {
  const num = typeof value === "string" ? Number(value) : Number(value);
  const sign = num < 0 ? "-" : "";
  const digits = Math.abs(Math.trunc(num)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}Rp ${digits}`;
}

/** Minimum DP: 10% dari total, dibulatkan ke atas ke kelipatan Rp1.000. */
export function minimumDownPayment(total: number): number {
  return Math.ceil((total * 0.1) / 1000) * 1000;
}

export interface InstallmentPlan {
  downPayment: number;
  remaining: number;
  tenor: number;
  installmentAmount: number;
  finalInstallmentAmount: number;
}

export function buildInstallmentPlan(total: number, downPayment: number, tenor: number): InstallmentPlan {
  const remaining = total - downPayment;
  const base = Math.floor(remaining / tenor);
  const final = remaining - base * (tenor - 1);
  return {
    downPayment,
    remaining,
    tenor,
    installmentAmount: base,
    finalInstallmentAmount: final,
  };
}

export function toNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string") return Number(value);
  return 0;
}

/** bigint dari postgres.js dikembalikan sebagai string; ubah aman untuk respons JSON. */
export function mapMoney<T extends Record<string, unknown>>(row: T, keys: (keyof T)[]): T {
  const out: Record<string, unknown> = { ...row };
  for (const key of keys) {
    const k = String(key);
    if (out[k] !== null && out[k] !== undefined) out[k] = toNumber(out[k]);
  }
  return out as T;
}
