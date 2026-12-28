/**
 * Aturan tema Pusara.
 *
 * Tema gelap hanya berlaku di area dashboard (`/app`). Landing page, halaman
 * masuk, dan halaman publik lain selalu terang. Daftar `DASHBOARD_PREFIXES`
 * harus sama dengan skrip pra-paint di `src/app.html`.
 */
export type ThemePreference = "light" | "dark" | "system";

export const THEME_STORAGE_KEY = "psr-theme";
export const THEME_KEY = THEME_STORAGE_KEY;
export const DASHBOARD_PREFIXES = ["/app"] as const;

export function isDashboardPath(pathname: string): boolean {
  return DASHBOARD_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function readThemePreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") return stored;
  } catch {
    // localStorage tidak tersedia (mode privat); jatuh ke System.
  }
  return "system";
}

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function resolveDark(preference: ThemePreference): boolean {
  return preference === "dark" || (preference === "system" && systemPrefersDark());
}

export const theme = $state({
  preference: "system" as ThemePreference,
  resolved: "light" as "light" | "dark",
});

let mediaQuery: MediaQueryList | null = null;

function applyTheme(preference: ThemePreference, pathname = window.location.pathname): void {
  if (typeof document === "undefined") return;
  const dark = isDashboardPath(pathname) && resolveDark(preference);
  const resolved = dark ? "dark" : "light";
  theme.preference = preference;
  theme.resolved = resolved;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themePreference = preference;
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", resolved === "dark" ? "#101612" : "#1F4D3D");
}

/** Terapkan tema ke `<html>`; hanya route dashboard yang boleh gelap. */
export function applyDocumentTheme(pathname = window.location.pathname): void {
  applyTheme(theme.preference, pathname);
}

/** Simpan pilihan dari Appearance lalu terapkan bila route mengizinkannya. */
export function saveThemeMode(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Preferensi tetap diterapkan untuk sesi ini walau penyimpanan gagal.
  }
  applyTheme(preference);
}

/** Dipanggil sekali dari root layout setelah mount; skrip inline di app.html sudah menerapkan tema sebelum render. */
export function initTheme(): void {
  if (typeof window === "undefined") return;
  const preference = readThemePreference();
  applyTheme(preference);
  if (!mediaQuery) {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaQuery.addEventListener("change", () => {
      if (theme.preference === "system") applyTheme("system");
    });
  }
}

export function setThemePreference(preference: ThemePreference): void {
  saveThemeMode(preference);
}
