/**
 * Which screen the app shows before any page: nothing yet, the lock screen,
 * the welcome screen, or the app.
 *
 * Pure, so the rule is tested without a browser (lock-screens.test.ts). The
 * rule that matters (phase3-spec §3 J3): while the data is locked, the
 * welcome screen, sample data and the dashboard never appear — whatever the
 * address says, and even if something reported a first run alongside.
 */
import type { BrowserStorageStatus } from "@shared/demo";

export type AppGate = "wait" | "lock" | "start" | "app";

export function appGate({ isDemo, checked, storage }: {
  isDemo: boolean;
  /** Whether the first status answer has come back. */
  checked: boolean;
  storage: Pick<BrowserStorageStatus, "firstRun" | "lock"> | null | undefined;
}): AppGate {
  if (!checked) return "wait";
  if (!isDemo) return "app";
  if (storage?.lock === "locked") return "lock";
  if (storage?.firstRun === true) return "start";
  return "app";
}
