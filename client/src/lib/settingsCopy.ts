/**
 * The words on the browser build's Settings page: "Backup & restore",
 * "Where is my data?" and the sample data card.
 *
 * Kept here, pure, so the wording is tested without a browser
 * (server/src/tests/settings-browser.test.ts) and so it keeps to the
 * glossary: "backup file", never "JSON" or "export"; "sample data", never
 * "demo"; "stored in this browser on this device", never "site data".
 */

const shortDate = (d: Date) => d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** The first line of "Backup & restore". */
export function backupStatusLine(lastExportAt: string | null | undefined): string {
  const last = lastExportAt ? new Date(lastExportAt) : null;
  const when = last && !Number.isNaN(last.getTime()) ? `Last backup ${shortDate(last)}` : "No backup yet";
  return `Stored in this browser on this device · ${when}`;
}

const transactions = (n: number) => `${n} ${n === 1 ? "transaction" : "transactions"}`;

/**
 * A file that isn't an Ikid backup, picked by mistake (a bank statement,
 * usually). Said the same on the welcome screen and in Settings; Settings
 * adds where statements go instead, since ↑ Import is right there.
 */
export const NOT_A_BACKUP =
  "That file isn't an Ikid backup file. Backup files are named like ikid-backup-2026-12-20.json.";
export const NOT_A_BACKUP_IN_SETTINGS = `${NOT_A_BACKUP} To add a bank statement, use ↑ Import.`;

/** The replace restore's dialog. */
export function replaceConfirmCopy(filename: string) {
  return {
    title: "Replace everything with this backup?",
    body:
      `Everything Ikid has in this browser now will be deleted and replaced with what's in ${filename}. ` +
      "This can't be undone.",
    confirmLabel: "Replace everything",
  } as const;
}

/**
 * The extra line in the replace dialog, when what's here now isn't all in a
 * backup file. Null when there's nothing to lose.
 */
export function unsavedWarning(transactionCount: number, newSinceBackup: number | undefined): string | null {
  if (transactionCount <= 0 || !newSinceBackup || newSinceBackup <= 0) return null;
  const n = newSinceBackup;
  return `You have ${transactions(n)} that ${n === 1 ? "isn't" : "aren't"} in any backup yet.`;
}

/** The message after the page reloads from a replace restore. */
export function restoredLine(restored: number, filename: string): string {
  return `Restored ${transactions(restored)} from ${filename}.`;
}

/** The message after the page reloads from "Add transactions from a backup file". */
export function mergedLine(added: number, alreadyHere: number, filename: string): string {
  return `Added ${transactions(added)} from ${filename}; ${alreadyHere} ${alreadyHere === 1 ? "was" : "were"} already here.`;
}

export const MERGE_LABEL = "Add transactions from a backup file";
export const MERGE_HELP = "Keeps what's here and adds anything new. Transactions already here are skipped.";

// ---------- "Where is my data?" ----------

export const STORED_LINE =
  "In this browser on this device. Ikid has no server that receives your data; the site only sends you the app.";
export const REMOVED_BY_LINE =
  "Clearing this browser's history or site data, or uninstalling the browser. A private window keeps nothing.";
export const REFUSED_LINE = "The browser said no. Saving backup files regularly is the safe way.";

/** "Kept by the browser": the browser's answer to "will you keep it?". */
export function keptLine(persisted: boolean | null | undefined): string {
  return persisted === true
    ? "Yes. The browser has agreed not to clear it on its own."
    : "Not guaranteed. The browser may clear it if the device runs low on space, or on iPhone and iPad, " +
        "after 7 days without a visit.";
}

/**
 * "About 1.2 MB", from `navigator.storage.estimate().usage`. Null when the
 * browser doesn't say, so the row is hidden rather than guessed.
 */
export function storageSizeLine(usageBytes: number | null | undefined): string | null {
  if (usageBytes == null || !Number.isFinite(usageBytes) || usageBytes < 0) return null;
  const mb = usageBytes / 1_000_000;
  return `About ${mb < 0.1 ? "0.1" : mb.toFixed(1)} MB`;
}

// ---------- sample data card ----------

export const TRY_SAMPLE_CONFIRM = {
  title: "Fill Ikid with two years of made-up numbers?",
  body: "You can remove them with Start with my own data.",
  confirmLabel: "Try with sample data",
} as const;

/** Which sample data card to show, if any. */
export function sampleCardKind(status: {
  isDemo: boolean;
  canLoadHere: boolean;
  browserStorage?: { readOnly?: unknown } | null;
}): "sample" | "empty" | null {
  if (status.browserStorage?.readOnly) return null;
  if (status.isDemo) return "sample";
  if (status.canLoadHere) return "empty";
  return null; // own data: nothing to offer
}
