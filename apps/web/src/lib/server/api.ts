import { error, isHttpError, isRedirect, redirect } from "@sveltejs/kit";
import { env } from "$env/dynamic/private";

export interface FieldError {
  path: string;
  message: string;
  summary?: string;
}

export class ServerApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly errors: FieldError[];

  constructor(status: number, code: string, message: string, errors: FieldError[] = []) {
    super(message);
    this.name = "ServerApiError";
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

function apiBase(): string {
  return (env.API_URL || "http://127.0.0.1:4788").replace(/\/+$/, "");
}

interface LoadEventLike {
  request: Request;
  url: URL;
  fetch: typeof fetch;
}

/** Panggil API dari server SvelteKit (load function), meneruskan cookie sesi pengguna. */
export async function serverApi<T = any>(
  event: LoadEventLike,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  const cookie = event.request.headers.get("cookie");
  if (cookie) headers.cookie = cookie;
  if (init.body !== undefined) headers["content-type"] = "application/json";

  let response: Response;
  try {
    response = await event.fetch(`${apiBase()}/api${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ServerApiError(503, "API_UNAVAILABLE", "Server API tidak dapat dihubungi. Pastikan layanan API berjalan.");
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
    if (response.status === 401) {
      const next = encodeURIComponent(event.url.pathname + event.url.search);
      throw redirect(303, `/masuk?next=${next}`);
    }
    throw new ServerApiError(
      response.status,
      payload?.code ?? "HTTP_ERROR",
      payload?.message ?? `Permintaan gagal (${response.status}).`,
      payload?.errors ?? [],
    );
  }
  return payload as T;
}

/** Ubah error load function menjadi error halaman SvelteKit yang wajar. */
export function asHttpError(err: unknown): never {
  if (isRedirect(err) || isHttpError(err)) throw err;
  if (err instanceof ServerApiError) {
    const status = err.status === 404 ? 404 : err.status === 403 ? 403 : err.status === 503 ? 503 : 502;
    throw error(status, err.message);
  }
  console.error("[load] unexpected error", err);
  throw error(500, "Terjadi kesalahan saat memuat halaman. Coba muat ulang beberapa saat lagi.");
}
