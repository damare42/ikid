/**
 * Which screen the app shows before any page: nothing yet, the lock screen,
 * "Choose a new unlock phrase", the welcome screen, or the app.
 *
 * Pure, so the rule is tested without a browser (lock-screens.test.ts). The
 * rule that matters (phase3-spec §3 J3): while the data is locked, the
 * welcome screen, sample data and the dashboard never appear — whatever the
 * address says, and even if something reported a first run alongside.
 */
import type { BrowserStorageStatus } from "@shared/demo";

export type AppGate = "wait" | "lock" | "newPhrase" | "start" | "app";

export function appGate({ isDemo, checked, storage, choosingPhrase = false }: {
  isDemo: boolean;
  /** Whether the first status answer has come back (and nothing is being reopened). */
  checked: boolean;
  storage: Pick<BrowserStorageStatus, "firstRun" | "lock"> | null | undefined;
  /**
   * A locked backup was just restored with its recovery code (lib/openRestored.ts):
   * a new unlock phrase comes before the app, as after "Use my recovery code".
   */
  choosingPhrase?: boolean;
}): AppGate {
  if (!checked) return "wait";
  if (!isDemo) return "app";
  if (storage?.lock === "locked") return "lock";
  if (choosingPhrase && storage?.lock === "unlocked") return "newPhrase";
  if (storage?.firstRun === true) return "start";
  return "app";
}
