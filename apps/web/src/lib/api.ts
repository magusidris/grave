export interface FieldError {
  path: string;
  message: string;
  summary?: string;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  errors?: FieldError[];
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly errors: FieldError[];

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.message);
    this.name = "ApiError";
    this.status = status;
    this.code = payload.code;
    this.errors = payload.errors ?? [];
  }

  field(path: string): string | undefined {
    return this.errors.find((item) => item.path === path)?.message;
  }

  get firstError(): string {
    return this.errors[0]?.message ?? this.message;
  }
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
}

/** Panggil API same-origin melalui proxy /api. Cookie sesi HttpOnly ikut terkirim. */
export async function api<T = any>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.idempotencyKey) headers["idempotency-key"] = options.idempotencyKey;

  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? (options.body !== undefined ? "POST" : "GET"),
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, {
      code: "NETWORK_ERROR",
      message: "Tidak dapat terhubung ke server. Periksa koneksi Anda lalu coba lagi.",
    });
  }

  const text = await response.text();
  let payload: any = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("/auth/login")) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.assign(`/masuk?next=${next}`);
    }
    throw new ApiError(
      response.status,
      payload ?? { code: "HTTP_ERROR", message: `Permintaan gagal (${response.status}). Coba lagi sebentar.` },
    );
  }
  return payload as T;
}

/** Idempotency-Key baru per aksi pengguna; dipakai ulang saat retry aksi yang sama. */
export function newIdempotencyKey(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${random}`;
}

/** Ambil pesan error yang layak ditampilkan dari error tak dikenal. */
export function errorMessage(error: unknown, fallback = "Terjadi kesalahan. Coba lagi."): string {
  if (error instanceof ApiError) return error.firstError || error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
