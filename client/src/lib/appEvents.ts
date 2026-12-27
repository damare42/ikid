/**
 * Small window events that let parts of the shell keep each other up to date
 * without a shared store.
 */

/**
 * Fired after anything that can change what the demo banner or the backup
 * reminder should say: a backup made or restored, a transaction added,
 * edited or deleted. The app is hash-routed, so moving to another screen is
 * not a reload, and a banner that fetched its status once would keep saying
 * the old thing until the next full reload.
 */
export const DATA_CHANGED_EVENT = "ikid:data-changed";
export const announceDataChanged = () => window.dispatchEvent(new Event(DATA_CHANGED_EVENT));

/**
 * App lock: this page just locked (Lock now, auto-lock, another tab's Lock
 * now, or a request refused with 423). The app drops every screen at once —
 * and with them everything each screen fetched — and shows the lock screen.
 */
export const LOCKED_EVENT = "ikid:locked";
export const announceLocked = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LOCKED_EVENT));
};

/** App lock was turned on or off, or unlocked: the app asks what state it is in now. */
export const LOCK_CHANGED_EVENT = "ikid:lock-changed";
export const announceLockChanged = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LOCK_CHANGED_EVENT));
};

/**
 * Whether a request to the in-browser API can change the saved data, and so
 * what the backup reminder counts. Anything but a read. Reading a statement
 * for the import review is a POST that saves nothing, so it doesn't count.
 *
 * Every page's add, edit and delete goes through here, which is why the
 * reminder strip no longer waits for a reload after a transaction is added
 * by hand.
 */
export function changesData(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (m === "GET" || m === "HEAD") return false;
  if (path.startsWith("/api/imports/preview")) return false;
  return true;
}

/**
 * The import dialog, open or not. While it is, the backup reminder strip
 * stays out of the way: the dialog's done step makes the same offer, and
 * being asked twice at once is how people learn to ignore both.
 */
export const IMPORT_DIALOG_EVENT = "ikid:import-dialog";
let importDialogOpen = false;
export function setImportDialogOpen(open: boolean): void {
  if (importDialogOpen === open) return;
  importDialogOpen = open;
  window.dispatchEvent(new Event(IMPORT_DIALOG_EVENT));
}
export function isImportDialogOpen(): boolean {
  return importDialogOpen;
}

/**
 * The backup reminder strip, on screen or not. The install card waits while
 * it is: a backup matters more than an icon, and two asks at once is one
 * too many. The card comes at the next moment the strip isn't there.
 */
export const BACKUP_REMINDER_EVENT = "ikid:backup-reminder";
let backupReminderShown = false;
export function setBackupReminderShown(shown: boolean): void {
  if (backupReminderShown === shown) return;
  backupReminderShown = shown;
  window.dispatchEvent(new Event(BACKUP_REMINDER_EVENT));
}
export function isBackupReminderShown(): boolean {
  return backupReminderShown;
}
