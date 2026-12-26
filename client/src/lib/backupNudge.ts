/**
 * When the browser build reminds someone to save a backup file, and what it
 * says.
 *
 * Only when there is something new to lose. A reminder that shows every week
 * whether or not anything changed teaches people to ignore it; one that
 * shows after an import, or after a week of changes, means something.
 *
 * Pure, so the rules are tested without a browser (server/src/tests).
 */
import type { BrowserStorageStatus } from "@shared/demo";
import { STORAGE } from "./build";

/** A backup at least this old, with changes since, earns a reminder. */
export const BACKUP_STALE_DAYS = 7;
/**
 * Saving the backup time is itself a save, a moment after the backup. Saves
 * within this long of the backup don't count as changes made since.
 */
export const SAVED_AFTER_BACKUP_GRACE_MS = 60_000;

const DAY_MS = 86_400_000;

export type BackupNudge = { kind: "never" | "new" | "stale"; text: string };

export interface BackupNudgeInput {
  /** How many transactions this browser holds. */
  transactions: number;
  storage: Pick<BrowserStorageStatus, "lastExportAt" | "lastSavedAt" | "newSinceBackup">;
}

const backupDate = (d: Date) => d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function backupNudge(status: BackupNudgeInput, now: Date): BackupNudge | null {
  const { transactions, storage } = status;
  if (transactions <= 0) return null;
  const last = storage.lastExportAt ? new Date(storage.lastExportAt) : null;
  if (!last || Number.isNaN(last.getTime())) {
    return { kind: "never", text: "Your data is only in this browser, and you haven't saved a backup file yet." };
  }
  const added = storage.newSinceBackup ?? 0;
  if (added > 0) {
    return {
      kind: "new",
      text: `${added} new ${added === 1 ? "transaction" : "transactions"} since your last backup on ${backupDate(last)}.`,
    };
  }
  const days = Math.floor((now.getTime() - last.getTime()) / DAY_MS);
  const saved = storage.lastSavedAt ? Date.parse(storage.lastSavedAt) : NaN;
  const changedSince = !Number.isNaN(saved) && saved - last.getTime() > SAVED_AFTER_BACKUP_GRACE_MS;
  if (days >= BACKUP_STALE_DAYS && changedSince) {
    return { kind: "stale", text: `Your last backup was ${days} days ago, and you've made changes since.` };
  }
  return null;
}

/**
 * What "Not now" remembers: the reminder as it stood. Hidden while this stays
 * the same; a new import or any saved change makes a new one, and the
 * reminder comes back.
 */
export function nudgeFingerprint(status: BackupNudgeInput, nudge: BackupNudge): string {
  return [nudge.kind, status.storage.newSinceBackup ?? 0, status.storage.lastExportAt ?? "", status.storage.lastSavedAt ?? ""].join("|");
}

/** The done step's one line once a backup exists (spec item 9, "Later imports"). */
export function sinceLastBackupLine(newSinceBackup: number, lastExportAt: string): string {
  const n = newSinceBackup;
  return `You've added ${n} ${n === 1 ? "transaction" : "transactions"} since your last backup (${backupDate(new Date(lastExportAt))}).`;
}

/** The done step's message once the file is on its way. */
export function backupReadyLine(filename: string): string {
  return `Backup file ready: ${filename}. Check it's in your Downloads, then keep a copy off this device, ` +
    "for example on a USB stick or in your own cloud storage.";
}

/**
 * The reminder strip's answer once its "Save a backup file" worked, shown in
 * the strip's place until the next screen. On iPhone and iPad the file goes
 * to the Files app, so that's where it says to look.
 */
export function stripSavedLine(filename: string, ios: boolean): string {
  return `Backup file ready: ${filename}. ` +
    (ios ? "Check it's in Files → Downloads." : "Check it's in your Downloads.");
}

/**
 * A backup file saved today with nothing changed since: everything here is
 * in it. The iOS install card then says so instead of asking for another.
 */
export function backupSavedToday(
  storage: Pick<BrowserStorageStatus, "lastExportAt" | "lastSavedAt" | "newSinceBackup"> | null | undefined,
  now: Date,
): boolean {
  if (!storage?.lastExportAt) return false;
  const last = new Date(storage.lastExportAt);
  if (Number.isNaN(last.getTime())) return false;
  if (last.toDateString() !== now.toDateString()) return false;
  if ((storage.newSinceBackup ?? 0) > 0) return false;
  const saved = storage.lastSavedAt ? Date.parse(storage.lastSavedAt) : NaN;
  return Number.isNaN(saved) || saved - last.getTime() <= SAVED_AFTER_BACKUP_GRACE_MS;
}

/** sessionStorage key for "Not now" on the backup reminder. */
export const NUDGE_DISMISSED_KEY = STORAGE.key("backupNudgeDismissed");
/**
 * Stored by "Not now" in the import's keep-it-safe step, which can't know the
 * reminder strip's fingerprint: the strip adopts whatever it would show next
 * as dismissed, and comes back once the data changes again.
 */
export const NUDGE_DISMISSED_PENDING = "pending";

export function dismissNudgeUntilChange(): void {
  try {
    window.sessionStorage.setItem(NUDGE_DISMISSED_KEY, NUDGE_DISMISSED_PENDING);
  } catch {
    /* no sessionStorage: the strip may ask once more */
  }
}
