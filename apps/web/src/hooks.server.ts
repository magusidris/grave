import { error, redirect, type Handle } from "@sveltejs/kit";
import { env } from "$env/dynamic/private";

function apiBase(): string {
  return (env.API_URL || "http://127.0.0.1:4788").replace(/\/+$/, "");
}

/**
 * Guard sesi untuk area admin (/app). Validasi dilakukan ke API /auth/me memakai cookie
 * HttpOnly; profil pengguna disimpan di event.locals untuk dipakai layout & halaman.
 */
export const handle: Handle = async ({ event, resolve }) => {
  event.locals.user = null;
  event.locals.site = null;

  const path = event.url.pathname;
  const isApp = path === "/app" || path.startsWith("/app/");
  const isLogin = path === "/masuk";
  const cookie = event.request.headers.get("cookie");

  if ((isApp || isLogin) && cookie) {
    let status = 0;
    try {
      const response = await fetch(`${apiBase()}/api/auth/me`, { headers: { cookie, accept: "application/json" } });
      status = response.status;
      if (response.ok) {
        const data = (await response.json()) as { user: App.SessionUser; site: App.SessionSite };
        event.locals.user = data.user;
        event.locals.site = data.site;
      }
    } catch {
      status = 0;
    }

    if (isApp && !event.locals.user) {
      if (status === 0) {
        throw error(503, "Server API tidak dapat dihubungi. Pastikan layanan API berjalan lalu muat ulang.");
      }
      const next = encodeURIComponent(path + event.url.search);
      throw redirect(303, `/masuk?next=${next}`);
    }
  } else if (isApp) {
    const next = encodeURIComponent(path + event.url.search);
    throw redirect(303, `/masuk?next=${next}`);
  }

  if (isLogin && event.locals.user) {
    throw redirect(303, "/app");
  }

  return resolve(event);
};
