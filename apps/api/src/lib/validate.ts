import { validationError, type FieldError } from "./errors";

export type Body = Record<string, unknown>;

export function asBody(value: unknown): Body {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Body;
}

export function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function has(body: Body, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

export class Checker {
  private errors: FieldError[] = [];

  constructor(private readonly prefix = "") {}

  add(path: string, message: string, summary?: string) {
    this.errors.push({ path: this.prefix + path, message, summary });
  }

  get ok() {
    return this.errors.length === 0;
  }

  fail(message?: string): never {
    throw validationError(this.errors, message);
  }

  string(
    body: Body,
    key: string,
    label: string,
    opts: { required?: boolean; min?: number; max?: number; pattern?: RegExp; patternMessage?: string } = {},
  ): string | undefined {
    const raw = body[key];
    const required = opts.required ?? false;
    if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
      if (required) this.add(key, `${label} wajib diisi.`, "wajib");
      return undefined;
    }
    if (typeof raw !== "string") {
      this.add(key, `${label} harus berupa teks.`, "format");
      return undefined;
    }
    const value = raw.trim();
    const min = opts.min ?? 1;
    const max = opts.max ?? 255;
    if (value.length < min) {
      this.add(key, `${label} minimal ${min} karakter.`, "terlalu pendek");
      return undefined;
    }
    if (value.length > max) {
      this.add(key, `${label} maksimal ${max} karakter.`, "terlalu panjang");
      return undefined;
    }
    if (opts.pattern && !opts.pattern.test(value)) {
      this.add(key, opts.patternMessage ?? `${label} formatnya tidak valid.`, "format");
      return undefined;
    }
    return value;
  }

  optionalString(body: Body, key: string, label: string, max = 255): string | null | undefined {
    if (!has(body, key)) return undefined;
    const raw = body[key];
    if (raw === null || (typeof raw === "string" && raw.trim() === "")) return null;
    if (typeof raw !== "string") {
      this.add(key, `${label} harus berupa teks.`, "format");
      return undefined;
    }
    const value = raw.trim();
    if (value.length > max) {
      this.add(key, `${label} maksimal ${max} karakter.`, "terlalu panjang");
      return undefined;
    }
    return value;
  }

  email(body: Body, key: string, label: string, opts: { required?: boolean } = {}): string | null | undefined {
    if (!has(body, key) || body[key] === null || body[key] === "") {
      if (opts.required) this.add(key, `${label} wajib diisi.`, "wajib");
      return opts.required ? undefined : null;
    }
    const value = this.string(body, key, label, { required: true, max: 190 });
    if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      this.add(key, `${label} tidak valid.`, "format");
      return undefined;
    }
    return value?.toLowerCase() ?? null;
  }

  int(
    body: Body,
    key: string,
    label: string,
    opts: { required?: boolean; min?: number; max?: number } = {},
  ): number | undefined {
    const raw = body[key];
    if (raw === undefined || raw === null || raw === "") {
      if (opts.required) this.add(key, `${label} wajib diisi.`, "wajib");
      return undefined;
    }
    const value = typeof raw === "number" ? raw : typeof raw === "string" && /^-?\d+$/.test(raw.trim()) ? Number(raw) : NaN;
    if (!Number.isInteger(value)) {
      this.add(key, `${label} harus berupa bilangan bulat.`, "format");
      return undefined;
    }
    if (opts.min !== undefined && value < opts.min) {
      this.add(key, `${label} minimal ${opts.min}.`, "terlalu kecil");
      return undefined;
    }
    if (opts.max !== undefined && value > opts.max) {
      this.add(key, `${label} maksimal ${opts.max}.`, "terlalu besar");
      return undefined;
    }
    return value;
  }

  optionalInt(body: Body, key: string, label: string, opts: { min?: number; max?: number } = {}): number | null | undefined {
    if (!has(body, key)) return undefined;
    if (body[key] === null || body[key] === "") return null;
    const value = this.int(body, key, label, opts);
    return this.ok ? (value ?? null) : undefined;
  }

  bool(body: Body, key: string, label: string, opts: { required?: boolean } = {}): boolean | undefined {
    const raw = body[key];
    if (raw === undefined || raw === null) {
      if (opts.required) this.add(key, `${label} wajib dipilih.`, "wajib");
      return undefined;
    }
    if (typeof raw !== "boolean") {
      this.add(key, `${label} harus bernilai true atau false.`, "format");
      return undefined;
    }
    return raw;
  }

  enum<T extends string>(
    body: Body,
    key: string,
    label: string,
    values: readonly T[],
    opts: { required?: boolean } = {},
  ): T | undefined {
    const raw = body[key];
    if (raw === undefined || raw === null || raw === "") {
      if (opts.required) this.add(key, `${label} wajib dipilih.`, "wajib");
      return undefined;
    }
    if (typeof raw !== "string" || !values.includes(raw as T)) {
      this.add(key, `${label} tidak valid.`, "format");
      return undefined;
    }
    return raw as T;
  }

  uuid(body: Body, key: string, label: string, opts: { required?: boolean } = {}): string | undefined {
    const raw = body[key];
    if (raw === undefined || raw === null || raw === "") {
      if (opts.required) this.add(key, `${label} wajib dipilih.`, "wajib");
      return undefined;
    }
    if (typeof raw !== "string" || !isUuid(raw)) {
      this.add(key, `${label} tidak valid.`, "format");
      return undefined;
    }
    return raw;
  }

  optionalUuid(body: Body, key: string, label: string): string | null | undefined {
    if (!has(body, key)) return undefined;
    if (body[key] === null || body[key] === "") return null;
    return this.uuid(body, key, label);
  }

  date(body: Body, key: string, label: string, opts: { required?: boolean } = {}): string | undefined {
    const raw = body[key];
    if (raw === undefined || raw === null || raw === "") {
      if (opts.required) this.add(key, `${label} wajib diisi.`, "wajib");
      return undefined;
    }
    if (typeof raw !== "string" || !isDateOnly(raw)) {
      this.add(key, `${label} harus berupa tanggal yang valid.`, "format");
      return undefined;
    }
    return raw;
  }

  optionalDate(body: Body, key: string, label: string): string | null | undefined {
    if (!has(body, key)) return undefined;
    if (body[key] === null || body[key] === "") return null;
    return this.date(body, key, label);
  }

  assumeOk(): void {
    if (!this.ok) this.fail();
  }
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function parseIdList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return [];
}

export function queryString(query: Record<string, unknown>, key: string): string | undefined {
  const value = query[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}
