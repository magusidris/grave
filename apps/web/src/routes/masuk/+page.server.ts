import { dev } from "$app/environment";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = ({ url }) => {
  const raw = url.searchParams.get("next") ?? "";
  // Hanya izinkan redirect relatif di origin yang sama.
  const next = raw.startsWith("/") && !raw.startsWith("//") ? raw : "/app";
  // Akun demo hanya ditampilkan saat pengembangan lokal, tidak di produksi.
  return { next, showDemoAccounts: dev };
};
