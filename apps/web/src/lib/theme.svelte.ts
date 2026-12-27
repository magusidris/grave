export type ThemePreference = "light" | "dark" | "system";

export const THEME_STORAGE_KEY = "psr-theme";

export const theme = $state({
  preference: "system" as ThemePreference,
  resolved: "light" as "light" | "dark",
});

let mediaQuery: MediaQueryList | null = null;

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function resolvePreference(preference: ThemePreference): "light" | "dark" {
  if (preference === "system") return systemPrefersDark() ? "dark" : "light";
  return preference;
}

function readStoredPreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") return stored;
  } catch {
    // localStorage tidak tersedia (mode privat); jatuh ke System.
  }
  return "system";
}

function applyTheme(preference: ThemePreference) {
  if (typeof document === "undefined") return;
  const resolved = resolvePreference(preference);
  theme.preference = preference;
  theme.resolved = resolved;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themePreference = preference;
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", resolved === "dark" ? "#101612" : "#1F4D3D");
}

/** Dipanggil sekali dari root layout setelah mount; skrip inline di app.html sudah menerapkan tema sebelum render. */
export function initTheme(): void {
  if (typeof window === "undefined") return;
  const preference = readStoredPreference();
  applyTheme(preference);
  if (!mediaQuery) {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaQuery.addEventListener("change", () => {
      if (theme.preference === "system") applyTheme("system");
    });
  }
}

export function setThemePreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Preferensi tetap diterapkan untuk sesi ini walau penyimpanan gagal.
  }
  applyTheme(preference);
}
