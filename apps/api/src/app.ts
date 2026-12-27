import { cors } from "@elysiajs/cors";
import { Elysia } from "elysia";
import { env } from "./env";
import { AppError } from "./lib/errors";
import { requestIp } from "./middleware/auth";
import { enforceRateLimit, GLOBAL_RATE_LIMIT, NETWORK_RATE_LIMIT, networkIdentity } from "./services/rate-limit";
import { auditRoutes } from "./routes/audit";
import { accountRoutes } from "./routes/account";
import { authRoutes } from "./routes/auth";
import { clusterRoutes } from "./routes/clusters";
import { customerRoutes } from "./routes/customers";
import { dashboardRoutes } from "./routes/dashboard";
import { healthRoutes } from "./routes/health";
import { invoiceRoutes } from "./routes/invoices";
import { orderRoutes } from "./routes/orders";
import { plotTypeRoutes } from "./routes/plot-types";
import { plotRoutes } from "./routes/plots";
import { publicRoutes } from "./routes/public";
import { referenceRoutes } from "./routes/reference";
import { reportRoutes } from "./routes/reports";
import { requestRoutes } from "./routes/requests";
import { settingsRoutes } from "./routes/settings";
import { userRoutes } from "./routes/users";

const requestIds = new WeakMap<Request, string>();

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cache-control": "no-store",
};

function requestIdOf(request: Request): string {
  return requestIds.get(request) ?? "unknown";
}

function jsonResponse(payload: unknown, status: number, requestId: string, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-request-id": requestId,
      ...SECURITY_HEADERS,
      ...extra,
    },
  });
}

const api = new Elysia({ prefix: "/api" })
  .use(healthRoutes)
  .use(authRoutes)
  .use(accountRoutes)
  .use(publicRoutes)
  .use(dashboardRoutes)
  .use(referenceRoutes)
  .use(clusterRoutes)
  .use(plotTypeRoutes)
  .use(plotRoutes)
  .use(customerRoutes)
  .use(requestRoutes)
  .use(orderRoutes)
  .use(invoiceRoutes)
  .use(reportRoutes)
  .use(auditRoutes)
  .use(userRoutes)
  .use(settingsRoutes);

export const app = new Elysia({ name: "pusara-api" })
  .use(
    cors({
      origin: env.corsOrigins.length > 0 ? env.corsOrigins : false,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
      exposeHeaders: ["x-request-id", "content-disposition"],
    }),
  )
  .onRequest(async ({ request, server }) => {
    let id = request.headers.get("x-request-id")?.trim().slice(0, 64) ?? "";
    if (!id || !/^[A-Za-z0-9._-]+$/.test(id)) id = crypto.randomUUID();
    requestIds.set(request, id);

    const pathname = new URL(request.url).pathname;
    if (request.method === "OPTIONS" || pathname === "/api/health" || pathname === "/api/health/ready") return;

    try {
      // Dua lapis longgar: circuit breaker global dan batas per jaringan /24 agar satu IP
      // tidak menghabiskan kuota pengguna lain di balik NAT/server SvelteKit yang sama.
      await enforceRateLimit("global", "all", GLOBAL_RATE_LIMIT.limit, GLOBAL_RATE_LIMIT.windowSeconds);
      const ip = requestIp(request, server as never);
      await enforceRateLimit("network", networkIdentity(ip), NETWORK_RATE_LIMIT.limit, NETWORK_RATE_LIMIT.windowSeconds);
    } catch (error) {
      if (error instanceof AppError) {
        const retryAfter = Number(error.details?.retryAfterSeconds ?? 60);
        return jsonResponse(
          { code: error.code, message: error.message, errors: [] },
          429,
          id,
          { "retry-after": String(retryAfter) },
        );
      }
      // Redis tidak tersedia: rate limit fail-open, readiness yang akan melaporkan.
    }
  })
  .onAfterHandle(({ request, set }) => {
    set.headers["x-request-id"] = requestIdOf(request);
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
      if (!(key in set.headers)) set.headers[key] = value;
    }
  })
  // Catatan: di Elysia 1.4, onError harus didaftarkan SEBELUM plugin route agar menangkap error dari plugin.
  .onError(({ code, error, request, set }) => {
    const requestId = requestIdOf(request);
    set.headers["x-request-id"] = requestId;
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) set.headers[key] = value;

    if (error instanceof AppError) {
      set.status = error.status;
      if (error.status === 429) {
        const retryAfter = Number(error.details?.retryAfterSeconds ?? 60);
        set.headers["retry-after"] = String(retryAfter);
      }
      return { code: error.code, message: error.message, errors: error.errors ?? [] };
    }

    if (code === "NOT_FOUND") {
      set.status = 404;
      return { code: "ROUTE_NOT_FOUND", message: "Endpoint tidak ditemukan.", errors: [] };
    }
    if (code === "PARSE") {
      set.status = 400;
      return { code: "INVALID_JSON", message: "Body permintaan bukan JSON yang valid.", errors: [] };
    }
    if (code === "VALIDATION") {
      set.status = 422;
      return {
        code: "VALIDATION_ERROR",
        message: "Permintaan tidak sesuai format yang diharapkan.",
        errors: [{ path: "request", message: "Format permintaan tidak sesuai." }],
      };
    }

    console.error(
      JSON.stringify({
        level: "error",
        msg: "unhandled_error",
        requestId,
        code,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }),
    );
    set.status = 500;
    return { code: "INTERNAL_ERROR", message: "Terjadi kesalahan pada server. Coba lagi atau hubungi developer.", errors: [] };
  })
  .use(api);
