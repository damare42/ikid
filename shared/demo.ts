/**
 * Demo-mode DTOs, shared by the Express server and the React client.
 * Dependency-free, like shared/types.ts.
 */

/**
 * The dedicated profile demo data is loaded into by default.
 *
 * It must survive `sanitizeProfileName` unchanged and pass `getDbPath`'s
 * bare-filename check — "demo" is lowercase, alphanumeric, not "." or "..",
 * and contains no separators, so it does.
 */
export const DEMO_PROFILE = "demo";

/** Settings keys that mark a profile as demo-generated. Visible in the DB. */
export const DEMO_MARKER_KEY = "demoProfile";
export const DEMO_SEED_KEY = "demoSeed";
export const DEMO_GENERATED_AT_KEY = "demoGeneratedAt";

/** The seed that ships. Same seed + same anchor date => byte-identical data. */
export const DEMO_SEED = 20260401;

export interface DemoCounts {
  accounts: number;
  transactions: number;
  merchants: number;
  budgets: number;
  goals: number;
  assets: number;
  assetSnapshots: number;
}

/** What a profile currently holds — the input to the load/reset safety guard. */
export interface DemoProfileCounts {
  transactions: number;
  accounts: number;
  assets: number;
  goals: number;
  budgets: number;
  imports: number;
}

/** What `GET /api/demo/status` returns for the *current* profile. */
export interface DemoStatusDTO {
  /** Is the profile serving this request demo data? Drives the UI banner. */
  isDemo: boolean;
  /** Name of the profile this status describes. */
  profile: string;
  seed: number | null;
  /** ISO timestamp the data was generated, or null when not a demo profile. */
  generatedAt: string | null;
  /** Inclusive date range of the generated history (YYYY-MM-DD), if demo. */
  range: { from: string; to: string } | null;
  /** Row counts for the profile serving this request (demo or not). */
  counts: DemoProfileCounts;
  /**
   * Could demo data be written into THIS profile right now? False whenever the
   * profile holds anything real — see `blockedReason` for what to do instead.
   */
  canLoadHere: boolean;
  blockedReason: string | null;
  /** Does the dedicated `demo` profile already exist on disk? */
  demoProfileExists: boolean;
  /** True when accounts are enabled, which disables profile switching. */
  authEnabled: boolean;
  /**
   * Browser build only: whether this session is being kept in the browser's
   * own storage. Absent on the server, where the data is a database file.
   */
  browserStorage?: BrowserStorageStatus;
}

export interface BrowserStorageStatus {
  /** False where IndexedDB is unavailable, and in the hosted demo — changes last until reload. */
  enabled: boolean;
  /**
   * The hosted demo: sample data, never kept, by design. The UI points to the
   * app for anything of the person's own rather than warning about storage.
   */
  ephemeral?: boolean;
  /** ISO timestamp of the last successful save, or null if none yet. */
  lastSavedAt: string | null;
  /** Why the last save or load failed, if it did. */
  error: string | null;
  /** ISO timestamp of the last JSON backup downloaded from this browser. */
  lastExportAt: string | null;
  /**
   * Set when the saved data can't be used by this page — written by a newer
   * version, or unreadable. Nothing is loaded or saved; every change is
   * refused so the stored data is kept as it is.
   */
  readOnly?: BrowserReadOnlyState | null;
  /**
   * Set when this tab replaced what it held with newer data saved by another
   * tab of the same browser. Shown once, until dismissed.
   */
  otherTab?: BrowserOtherTabNotice | null;
  /**
   * Nothing is stored yet and the person hasn't chosen how to start (sample
   * data, their own, or a backup file). Nothing is saved while this is true;
   * the app shows the welcome screen. Never true while `readOnly` is set.
   */
  firstRun?: boolean;
  /**
   * Transactions added since the last backup file (`createdAt` after
   * `lastExportAt`), or all of them if there has never been one. Drives the
   * backup reminder.
   */
  newSinceBackup?: number;
  /**
   * App lock: `off`; `locked` — stored data this page can't open without
   * the phrase, so nothing is loaded, shown or saved (never `firstRun`); or
   * `unlocked` in this tab.
   */
  lock?: "off" | "locked" | "unlocked";
  /**
   * The browser's last answer to "will you keep this site's data?"
   * (`navigator.storage.persisted()`), or null where it can't say.
   */
  persisted?: boolean | null;
}

export interface BrowserOtherTabNotice {
  /** ISO timestamp of the reload — identifies this notice for dismissal. */
  at: string;
  /** Whether a change made in this tab at the same moment couldn't be kept. */
  lostChange: boolean;
  /** Plain-words explanation for the banner. */
  message: string;
}

export interface BrowserReadOnlyState {
  reason: "newer" | "unreadable";
  /** Plain-words explanation for the banner. */
  message: string;
  /** Technical cause, when there is one. */
  detail: string | null;
}

/**
 * Where to put the demo data.
 * - "demo"    — the dedicated `demo` profile (its own SQLite file). Default.
 * - "current" — the profile serving this request, only if it is empty.
 */
export type DemoTarget = "demo" | "current";

export interface DemoLoadRequest {
  target?: DemoTarget;
}

export interface DemoLoadResultDTO {
  profile: string;
  /** True when the server also made this the active profile (open mode only). */
  activated: boolean;
  seed: number;
  range: { from: string; to: string };
  counts: DemoCounts;
  /** Human-readable next step, safe to show verbatim. */
  note: string;
}
