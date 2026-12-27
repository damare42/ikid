/**
 * Light or dark, from the choice kept in this browser (Settings, or the
 * header's toggle): "light", "dark", or "system" to follow the device.
 *
 * Applied in main.tsx before the first render, so every screen — the lock
 * screen and the welcome screen included, which come before the app shell —
 * opens in the right theme, with no flash of the other one. The choice is a
 * preference, not money data (lockCopy NOT_COVERED_PREFERENCES), so it is
 * readable while Ikid is locked.
 */
import { STORAGE } from "./build";

export const THEME_KEY = STORAGE.key("theme");

/** Whether `theme` means dark, given what the device prefers. Pure. */
export function isDarkTheme(theme: string | null | undefined, deviceIsDark: boolean): boolean {
  return theme === "dark" || ((theme ?? "system") === "system" && deviceIsDark);
}

/** The kept choice, or "system" when there is none (or storage is refused). */
export function storedTheme(): string {
  try {
    return localStorage.getItem(THEME_KEY) ?? "system";
  } catch {
    return "system";
  }
}

export function applyTheme(theme: string): void {
  const deviceIsDark = typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", isDarkTheme(theme, deviceIsDark));
}
