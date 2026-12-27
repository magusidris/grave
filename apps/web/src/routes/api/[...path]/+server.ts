import type { RequestHandler } from "./$types";
import { env } from "$env/dynamic/private";

function apiBase(): string {
  return (env.API_URL || "http://127.0.0.1:4788").replace(/\/+$/, "");
}

const FORWARD_REQUEST_HEADERS = ["cookie", "authorization", "content-type", "idempotency-key", "x-request-id", "accept"];
const FORWARD_RESPONSE_HEADERS = ["content-type", "content-disposition", "x-request-id", "x-cache", "retry-after", "cache-control"];

async function proxy({ request, params, url }: Parameters<RequestHandler>[0]): Promise<Response> {
  const target = `${apiBase()}/api/${params.path ?? ""}${url.search}`;
  const headers = new Headers();
  for (const name of FORWARD_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      redirect: "manual",
    });
  } catch {
    return new Response(
      JSON.stringify({ code: "API_UNAVAILABLE", message: "Server API tidak dapat dihubungi. Coba lagi sebentar.", errors: [] }),
      { status: 502, headers: { "content-type": "application/json; charset=utf-8" } },
    );
  }

  const outHeaders = new Headers();
  for (const name of FORWARD_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) outHeaders.set(name, value);
  }
  for (const cookie of upstream.headers.getSetCookie()) {
    outHeaders.append("set-cookie", cookie);
  }
  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
}

export const GET: RequestHandler = proxy;
export const POST: RequestHandler = proxy;
export const PUT: RequestHandler = proxy;
export const PATCH: RequestHandler = proxy;
export const DELETE: RequestHandler = proxy;
export const OPTIONS: RequestHandler = proxy;
